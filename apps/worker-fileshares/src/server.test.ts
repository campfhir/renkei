/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The HTTP seam's own contract: bearer auth fails closed, operations
 * dispatch to the service layer with the caller's exact parameters, errors
 * map onto statuses mechanically, and file bytes travel as raw bodies. The
 * service functions are mocked — their behavior is pinned in the package's
 * service.test.ts; here the subject is the wire.
 */

jest.mock('@renkei/connector-fileshares', () => {
  const actual = jest.requireActual<typeof import('@renkei/connector-fileshares')>(
    '@renkei/connector-fileshares'
  );
  return {
    ...actual,
    serviceListFolder: jest.fn(),
    serviceStatEntry: jest.fn(),
    serviceReadFile: jest.fn(),
    serviceWriteFile: jest.fn(),
    serviceWritePart: jest.fn(),
    serviceDiscardPart: jest.fn(),
    serviceMakeFolder: jest.fn(),
    serviceRemoveEntry: jest.fn(),
    servicePreviewRemove: jest.fn(),
    serviceMoveEntry: jest.fn(),
    serviceRenameEntry: jest.fn(),
    serviceTestConnection: jest.fn(),
  };
});

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createFileshareServer } from './server';

const mocked = jest.requireMock<{
  serviceListFolder: jest.Mock;
  serviceStatEntry: jest.Mock;
  serviceReadFile: jest.Mock;
  serviceWriteFile: jest.Mock;
  serviceWritePart: jest.Mock;
  serviceRemoveEntry: jest.Mock;
  serviceMoveEntry: jest.Mock;
  serviceTestConnection: jest.Mock;
}>('@renkei/connector-fileshares');

const API_KEY = 'test-worker-key';
let server: Server;
let base: string;

beforeAll(async () => {
  server = createFileshareServer({
    apiKeys: [API_KEY],
    maxTransferBytes: async () => 1024,
    maxUploadBytes: async () => 1_000_000,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
});

beforeEach(() => jest.clearAllMocks());

function post(path: string, body: unknown, key: string | null = API_KEY): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

// The credential the delegate attaches rides on the target; these tests
// mock the service, so none is needed and the parsed field reads null.
const TARGET = {
  shareId: 'share-1',
  subject: 'auth0|alice',
  credentials: null,
};
/** The write route addresses its target by query string; the credential rides a header, not the query. */
const TARGET_QUERY = {
  shareId: TARGET.shareId,
  subject: TARGET.subject,
};

describe('authentication', () => {
  it('serves /health without a key', async () => {
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
  });

  it('refuses a missing key and a wrong key alike', async () => {
    for (const key of [null, 'wrong-key']) {
      const response = await post('/v1/list', { ...TARGET, path: '/' }, key);
      expect(response.status).toBe(401);
    }
    expect(mocked.serviceListFolder).not.toHaveBeenCalled();
  });

  it('refuses everything when no keys are configured', async () => {
    const closed = createFileshareServer({
      apiKeys: [],
    });
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/list`, {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
        body: '{}',
      });
      expect(response.status).toBe(401);
    } finally {
      await new Promise<void>((resolve) => closed.close(() => resolve()));
    }
  });
});

describe('dispatch and serialization', () => {
  it('forwards list parameters and serializes entry dates', async () => {
    mocked.serviceListFolder.mockResolvedValue({
      ok: true,
      val: {
        share: { id: 'share-1', name: 'Accounting' },
        path: '/docs',
        entries: [
          {
            name: 'a.txt',
            path: '/docs/a.txt',
            kind: 'file',
            size: 5,
            modifiedAt: new Date('2026-01-02T03:04:05.000Z'),
          },
        ],
      },
    });
    const response = await post('/v1/list', { ...TARGET, path: '/docs' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      share: { id: 'share-1', name: 'Accounting' },
      path: '/docs',
      entries: [
        {
          name: 'a.txt',
          path: '/docs/a.txt',
          kind: 'file',
          size: 5,
          modifiedAt: '2026-01-02T03:04:05.000Z',
        },
      ],
    });
    expect(mocked.serviceListFolder).toHaveBeenCalledWith({}, TARGET, '/docs');
  });

  it('maps service error tags onto statuses and keeps the message', async () => {
    const cases: Array<[string, number]> = [
      ['no_share', 404],
      ['access_denied', 403],
      ['not_connected', 403],
      ['not_empty', 409],
      ['bad_path', 400],
      ['bad_credentials', 503],
      ['timeout', 504],
    ];
    for (const [tag, status] of cases) {
      mocked.serviceStatEntry.mockResolvedValue({
        ok: false,
        val: undefined,
        err: { type: tag, message: `because ${tag}` },
      });
      const response = await post('/v1/stat', { ...TARGET, path: '/x' });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: { type: tag, message: `because ${tag}` },
      });
    }
  });

  it('rejects a body missing the subject before touching the service', async () => {
    const response = await post('/v1/stat', { shareId: 's', path: '/x' });
    expect(response.status).toBe(400);
    expect(mocked.serviceStatEntry).not.toHaveBeenCalled();
  });

  it('answers an unknown operation with 404 and malformed JSON with 400', async () => {
    const unknown = await post('/v1/nonsense', {});
    expect(unknown.status).toBe(404);
    const malformed = await fetch(`${base}/v1/list`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}` },
      body: 'not json',
    });
    expect(malformed.status).toBe(400);
  });

  it('a crash inside a handler is a 500, not a hung socket', async () => {
    mocked.serviceStatEntry.mockRejectedValue(new Error('boom'));
    const response = await post('/v1/stat', { ...TARGET, path: '/x' });
    expect(response.status).toBe(500);
  });
});

describe('file bytes', () => {
  it('read answers the raw bytes as octet-stream, capped at the org limit', async () => {
    mocked.serviceReadFile.mockResolvedValue({
      ok: true,
      val: {
        share: { id: 'share-1', name: 'Accounting' },
        path: '/a.bin',
        bytes: new Uint8Array([1, 2, 3]),
      },
    });
    const response = await post('/v1/read', { ...TARGET, path: '/a.bin', maxBytes: 999_999 });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    // The requested cap never exceeds the org limit the deps supply (1024).
    expect(mocked.serviceReadFile.mock.calls[0][3]).toBe(1024);
  });

  it('write forwards the raw body with query-string addressing', async () => {
    mocked.serviceWriteFile.mockResolvedValue({
      ok: true,
      val: { share: { id: 'share-1', name: 'Accounting' }, path: '/up.bin' },
    });
    const query = new URLSearchParams({ ...TARGET_QUERY, path: '/up.bin' });
    const response = await fetch(`${base}/v1/write?${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
      body: new Uint8Array([9, 8, 7]),
    });
    expect(response.status).toBe(200);
    const [, target, path, bytes, limit] = mocked.serviceWriteFile.mock.calls[0];
    expect(target).toEqual(TARGET);
    expect(path).toBe('/up.bin');
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([9, 8, 7]));
    expect(limit).toBe(1024);
  });

  it('a write body over the org limit is 413 without reaching the service', async () => {
    const query = new URLSearchParams({ ...TARGET_QUERY, path: '/big.bin' });
    const response = await fetch(`${base}/v1/write?${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(2048),
    });
    expect(response.status).toBe(413);
    expect(mocked.serviceWriteFile).not.toHaveBeenCalled();
  });

  it('an empty write body is refused', async () => {
    const query = new URLSearchParams({ ...TARGET_QUERY, path: '/empty.bin' });
    const response = await fetch(`${base}/v1/write?${query}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
    });
    expect(response.status).toBe(400);
    expect(mocked.serviceWriteFile).not.toHaveBeenCalled();
  });
});

describe('a file in pieces', () => {
  const query = (extra: Record<string, string>) =>
    new URLSearchParams({ ...TARGET_QUERY, path: '/big.bin', ...extra });
  const send = (params: Record<string, string>, body: Uint8Array) =>
    fetch(`${base}/v1/write-part?${query(params)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
      body,
    });

  it('hands the piece to the service as a stream, with where it goes and the upload limit', async () => {
    let received = 0;
    mocked.serviceWritePart.mockImplementation(
      async (
        _deps: unknown,
        _target: unknown,
        _path: unknown,
        piece: { source: AsyncIterable<Uint8Array> }
      ) => {
        for await (const part of piece.source) received += part.byteLength;
        return {
          ok: true,
          val: {
            share: { id: 'share-1', name: 'Accounting' },
            path: '/big.bin',
            offset: 5000,
            done: false,
            moved: false,
          },
        };
      }
    );
    // Past the direct transfer limit (1024 here): a piece is not bound by it.
    const response = await send({ offset: '1000', total: '9000' }, new Uint8Array(4000));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ offset: 5000, done: false, path: '/big.bin' });
    expect(received).toBe(4000);
    const [, target, path, piece, limit] = mocked.serviceWritePart.mock.calls[0];
    expect(target).toEqual(TARGET);
    expect(path).toBe('/big.bin');
    expect(piece).toMatchObject({ offset: 1000, total: 9000 });
    expect(limit).toBe(1_000_000);
  });

  it('answers 409 with where the share is when the piece starts elsewhere', async () => {
    mocked.serviceWritePart.mockResolvedValue({
      ok: true,
      val: {
        share: { id: 'share-1', name: 'Accounting' },
        path: '/big.bin',
        offset: 300,
        done: false,
        moved: true,
      },
    });
    const response = await send({ offset: '0', total: '9000' }, new Uint8Array(10));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { type: 'offset_mismatch' },
      offset: 300,
    });
  });

  it('refuses a piece that does not say where it goes', async () => {
    const response = await send({ offset: 'x', total: '9000' }, new Uint8Array(10));
    expect(response.status).toBe(400);
    expect(mocked.serviceWritePart).not.toHaveBeenCalled();
  });

  it('says a file over the limit is too large', async () => {
    mocked.serviceWritePart.mockResolvedValue({ ok: false, err: { type: 'too_large' } });
    const response = await send({ offset: '0', total: '9000' }, new Uint8Array(10));
    expect(response.status).toBe(413);
  });
});

describe('test-connection payload validation', () => {
  it('dispatches a valid credential against the stored share', async () => {
    mocked.serviceTestConnection.mockResolvedValue({ ok: true, val: { entries: 3 } });
    const response = await post('/v1/test-connection', {
      shareId: 'share-1',
      credentials: { protocol: 'sftp', username: 'alice', password: 'pw' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ entries: 3 });
    expect(mocked.serviceTestConnection).toHaveBeenCalledWith(expect.anything(), 'share-1', {
      protocol: 'sftp',
      username: 'alice',
      password: 'pw',
    });
  });

  it('refuses malformed or missing credentials before touching the service', async () => {
    for (const credentials of [
      undefined,
      { protocol: 'sftp' },
      { protocol: 'ftp', username: 'x' },
    ]) {
      const response = await post('/v1/test-connection', {
        shareId: 'share-1',
        credentials,
      });
      expect(response.status).toBe(400);
    }
    expect(mocked.serviceTestConnection).not.toHaveBeenCalled();
  });
});
