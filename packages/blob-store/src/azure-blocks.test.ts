/**
 * What the Azure backend sends for an object written in blocks and for a
 * ranged read, against a server in this process that answers as Blob
 * Storage does for those calls. It shows the requests' shape — a block's
 * body streamed under a Content-Length, the block list, the range header
 * — not the service's own behaviour; stream.test.ts runs the same store
 * against Azurite or a real account when one is named.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createAzureBlobStore } from './azure';
import type { BlobStore } from './contract';

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  bodyBytes: number;
}

let server: Server;
let store: BlobStore;
let seen: Seen[];
/** Staged blocks by block id, and committed blobs by path. */
let staged: Map<string, Buffer>;
let blobs: Map<string, Buffer>;

function bodyOf(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
    request.on('aborted', () => reject(new Error('aborted')));
  });
}

beforeEach(async () => {
  seen = [];
  staged = new Map();
  blobs = new Map();
  server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://fake');
      // A request the client gave up on half way carries no whole body: it stages nothing.
      const body = await bodyOf(request).catch(() => null);
      if (!body) return;
      seen.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        bodyBytes: body.byteLength,
      });
      const comp = url.searchParams.get('comp');
      if (url.searchParams.get('restype') === 'container') {
        response.writeHead(201).end();
      } else if (request.method === 'PUT' && comp === 'block') {
        staged.set(`${url.pathname}#${url.searchParams.get('blockid')}`, body);
        response.writeHead(201).end();
      } else if (request.method === 'PUT' && comp === 'blocklist') {
        const ids = [...body.toString('utf8').matchAll(/<Latest>([^<]+)<\/Latest>/g)].map(
          (match) => match[1]
        );
        const parts = ids.flatMap((id) => staged.get(`${url.pathname}#${id}`) ?? []);
        if (parts.length !== ids.length) {
          response.writeHead(400, { 'x-ms-error-code': 'InvalidBlockList' }).end();
          return;
        }
        blobs.set(url.pathname, Buffer.concat(parts));
        response.writeHead(201).end();
      } else if (request.method === 'GET') {
        const blob = blobs.get(url.pathname);
        if (!blob) {
          response.writeHead(404, { 'x-ms-error-code': 'BlobNotFound' }).end();
          return;
        }
        const range = /^bytes=(\d+)-(\d+)$/.exec(String(request.headers['x-ms-range'] ?? ''));
        if (!range && url.pathname.endsWith('/slow')) {
          // Always moving, never quick: a piece every 50 ms.
          response.writeHead(200, { 'content-length': blob.byteLength });
          for await (const piece of cut(blob, Math.ceil(blob.byteLength / 10))) {
            response.write(piece);
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          response.end();
          return;
        }
        if (!range) {
          response.writeHead(200, { 'content-length': blob.byteLength }).end(blob);
          return;
        }
        const start = Number(range[1]);
        if (start >= blob.byteLength) {
          response.writeHead(416, { 'x-ms-error-code': 'InvalidRange' }).end();
          return;
        }
        const part = blob.subarray(start, Number(range[2]) + 1);
        response.writeHead(206, { 'content-length': part.byteLength }).end(part);
      } else {
        response.writeHead(500).end();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the server has no port');
  store = createAzureBlobStore({
    provider: 'azure',
    account: 'devstoreaccount1',
    key: Buffer.from('not a real key').toString('base64'),
    container: 'files',
    endpoint: `http://127.0.0.1:${address.port}/devstoreaccount1`,
  });
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}

const first = Buffer.alloc(200_000, 'a');
const second = Buffer.alloc(1_234, 'b');

describe('a block sent to Azure', () => {
  it('is streamed under its Content-Length, signed, to a block id of its index', async () => {
    const put = await store.putBlock('chat/k/file', 1, cut(second, 100), second.byteLength);
    if (!put.ok) throw new Error(`expected ok: ${put.err.message}`);
    const request = seen.find((entry) => entry.url.includes('comp=block'));
    expect(request?.method).toBe('PUT');
    // A length, not chunked: the service refuses a block without one.
    expect(request?.headers['content-length']).toBe(String(second.byteLength));
    expect(request?.headers['transfer-encoding']).toBeUndefined();
    expect(request?.bodyBytes).toBe(second.byteLength);
    expect(request?.headers.authorization).toMatch(/^SharedKey devstoreaccount1:/);
    const id = new URL(request?.url ?? '', 'http://fake').searchParams.get('blockid') ?? '';
    expect(Buffer.from(id, 'base64').toString()).toBe('block-00000001');
  });

  it('is not staged when its body ends short of the length it was given', async () => {
    const put = await store.putBlock('chat/k/file', 0, cut(second, 100), second.byteLength + 10);
    expect(put.ok).toBe(false);
    expect(staged.size).toBe(0);
  });

  it('is not staged when its body runs past the length it was given', async () => {
    const put = await store.putBlock('chat/k/file', 0, cut(second, 100), second.byteLength - 10);
    expect(put.ok).toBe(false);
    expect(staged.size).toBe(0);
  });
});

describe('blocks committed to Azure', () => {
  it('become the object in index order, and a range of it reads back', async () => {
    await store.putBlock('chat/k/file', 1, cut(second, 100), second.byteLength);
    await store.putBlock('chat/k/file', 0, cut(first, 30_000), first.byteLength);
    const committed = await store.commitBlocks('chat/k/file', 2, 'application/octet-stream');
    if (!committed.ok) throw new Error(`expected ok: ${committed.err.message}`);
    const list = seen.find((entry) => entry.url.includes('comp=blocklist'));
    expect(list?.headers['x-ms-blob-content-type']).toBe('application/octet-stream');

    const range = await store.getObjectRange('chat/k/file', first.byteLength - 2, 6);
    if (!range.ok) throw new Error('expected ok');
    expect(range.val.contentLength).toBe(6);
    expect(await new Response(range.val.body).text()).toBe('aabbbb');
    const get = seen.find((entry) => entry.method === 'GET');
    expect(get?.headers['x-ms-range']).toBe(
      `bytes=${first.byteLength - 2}-${first.byteLength + 3}`
    );
  });

  it('are refused when one was never put', async () => {
    await store.putBlock('chat/k/file', 0, cut(first, 30_000), first.byteLength);
    const committed = await store.commitBlocks('chat/k/file', 2, 'application/octet-stream');
    expect(!committed.ok && committed.err.type).toBe('PROVIDER_ERROR');
    expect(blobs.size).toBe(0);
  });
});

describe('a range read from Azure', () => {
  it('is OUT_OF_RANGE past the end and NOT_FOUND for a missing object', async () => {
    await store.putBlock('chat/k/file', 0, cut(second, 100), second.byteLength);
    await store.commitBlocks('chat/k/file', 1, 'application/octet-stream');
    const past = await store.getObjectRange('chat/k/file', second.byteLength, 10);
    expect(!past.ok && past.err.type).toBe('OUT_OF_RANGE');
    const missing = await store.getObjectRange('chat/k/missing', 0, 10);
    expect(!missing.ok && missing.err.type).toBe('NOT_FOUND');
  });
});

describe('a whole object read from Azure', () => {
  it('may take longer than any one request is given, as long as bytes keep moving', async () => {
    await store.putBlock('archives/slow', 0, cut(first, 30_000), first.byteLength);
    await store.commitBlocks('archives/slow', 1, 'application/zstd');
    // The limit on a whole request, brought down to less than this read takes.
    const real = AbortSignal.timeout.bind(AbortSignal);
    const timeout = jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(200));
    try {
      const read = await store.getObjectStream('archives/slow');
      if (!read.ok) throw new Error(`expected ok: ${read.err.type}`);
      const bytes = Buffer.from(await new Response(read.val.body).arrayBuffer());
      expect(bytes.equals(first)).toBe(true);
    } finally {
      timeout.mockRestore();
    }
  });

  it('is NOT_FOUND when there is none', async () => {
    const missing = await store.getObjectStream('archives/missing');
    expect(!missing.ok && missing.err.type).toBe('NOT_FOUND');
  });
});
