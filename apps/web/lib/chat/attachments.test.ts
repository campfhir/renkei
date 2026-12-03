/* eslint-disable @typescript-eslint/consistent-type-assertions -- a faked store and loosely typed errors for fakes that never reach a provider */
import { ok, err } from '@campfhir/safe-functions/helpers';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createLocalBlobStore, resolveTenantBlobStore, type BlobStore } from '@renkei/blob-store';
import { isSealedFile, sealFileStream } from '@renkei/crypto';
import {
  DIRECT_READ_MAX_BYTES,
  massUploadManifest,
  NEEDS_OCR,
  openAttachmentStream,
  readAttachmentBytes,
  type AttachmentRow,
} from './attachments';
import { resourceCipher, unavailableCipher } from './content-crypto';

jest.mock('@renkei/blob-store', () => ({
  ...jest.requireActual<typeof import('@renkei/blob-store')>('@renkei/blob-store'),
  resolveTenantBlobStore: jest.fn(),
}));
const storeMock = jest.mocked(resolveTenantBlobStore);

function row(over: Partial<AttachmentRow>): AttachmentRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    ownerSubject: 'u',
    chatId: 'c',
    keyKind: 'chat',
    keyRef: 'c',
    messageId: null,
    blobKey: 'k',
    filename: 'cv.pdf',
    contentType: 'application/pdf',
    sizeBytes: 10,
    extractStatus: 'done',
    origin: 'upload',
    summary: null,
    keywords: [],
    digestStatus: 'none',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  };
}

describe('massUploadManifest', () => {
  it('lists every file by id without inlining any text', () => {
    const block = massUploadManifest([
      row({ id: 'a', filename: 'one.pdf' }),
      row({ id: 'b', filename: 'scan.pdf', extractStatus: NEEDS_OCR }),
      row({ id: 'c', filename: 'bad.pdf', extractStatus: 'ocr_failed' }),
    ]);
    expect(block.type).toBe('text');
    const text = block.type === 'text' ? block.text : '';
    expect(text).toContain('count="3"');
    expect(text).toContain('id=a name="one.pdf"');
    expect(text).toContain('id=b name="scan.pdf" type=application/pdf size=10 text=ocr-pending');
    expect(text).toContain('id=c name="bad.pdf" type=application/pdf size=10 text=ocr_failed');
    expect(text).toContain('chat_read_attachment');
  });
});

describe('readAttachmentBytes', () => {
  const cipher = resourceCipher({
    id: '00000000-0000-4000-8000-00000000c0de',
    key: Buffer.alloc(32, 3),
  });
  const other = resourceCipher({
    id: '00000000-0000-4000-8000-00000000beef',
    key: Buffer.alloc(32, 9),
  });
  const file = { blobKey: 'chat/t/a1' };
  /** What the store was last handed to write, read to its end as a store reads it. */
  let written: Buffer | null = null;
  const putObjectStream = jest.fn(
    async (_key: string, body: AsyncIterable<Uint8Array>, _contentType: string) => {
      const parts: Uint8Array[] = [];
      for await (const part of body) parts.push(part);
      written = Buffer.concat(parts);
      return ok({ sizeBytes: written.byteLength });
    }
  );
  const holding = (bytes: Uint8Array | null, error: 'NOT_FOUND' | 'PROVIDER_ERROR' = 'NOT_FOUND') =>
    storeMock.mockResolvedValue(
      ok({
        provider: 'local',
        ensureContainer: jest.fn(),
        deleteObject: jest.fn(),
        getObjectStream: jest.fn(),
        getObject: jest.fn(async () =>
          bytes ? ok({ bytes, contentType: null }) : err(error, { message: 'no' })
        ),
        putObjectStream,
      } as never)
    );

  beforeEach(() => jest.clearAllMocks());

  it('opens a sealed file under its key and leaves the store alone', async () => {
    const sealed = cipher.sealBytes(Buffer.from('the file'));
    holding(sealed.ok ? sealed.val : Buffer.alloc(0));
    const read = await readAttachmentBytes(file, cipher);
    expect(read.ok && Buffer.from(read.val).toString()).toBe('the file');
    expect(putObjectStream).not.toHaveBeenCalled();
  });

  it('answers a file sealed under another key, or opened with no key, as CONTENT_KEY', async () => {
    const sealed = cipher.sealBytes(Buffer.from('the file'));
    holding(sealed.ok ? sealed.val : Buffer.alloc(0));
    const wrong = await readAttachmentBytes(file, other);
    expect(!wrong.ok && wrong.err.type).toBe('CONTENT_KEY');
    expect(!wrong.ok && wrong.err.message).toMatch(/another key \(00000000…\)/);
    const none = await readAttachmentBytes(file, unavailableCipher('delegation'));
    expect(!none.ok && none.err.type).toBe('CONTENT_KEY');
    expect(putObjectStream).not.toHaveBeenCalled();
  });

  it('reads a file stored in the clear and seals it in place under the reader’s key', async () => {
    holding(Buffer.from('plain file'));
    const read = await readAttachmentBytes(file, cipher);
    expect(read.ok && Buffer.from(read.val).toString()).toBe('plain file');
    expect(putObjectStream).toHaveBeenCalledTimes(1);
    expect(putObjectStream.mock.calls[0][0]).toBe('chat/t/a1');
    expect(putObjectStream.mock.calls[0][2]).toBe('application/octet-stream');
    // Sealed in pieces (renc3b), as every file written from here on is.
    expect(written !== null && isSealedFile(written)).toBe(true);
    holding(written);
    const reopened = await readAttachmentBytes(file, cipher);
    expect(reopened.ok && Buffer.from(reopened.val).toString()).toBe('plain file');
  });

  it('leaves a file in the clear for the next reader when this one has no key to seal with', async () => {
    holding(Buffer.from('plain file'));
    const read = await readAttachmentBytes(file, unavailableCipher('no-key'));
    expect(read.ok && Buffer.from(read.val).toString()).toBe('plain file');
    expect(putObjectStream).not.toHaveBeenCalled();
  });

  it('opens a file sealed in chunks, and says CONTENT_KEY for one under another key', async () => {
    const sealing = cipher.sealStream(
      (async function* () {
        yield Buffer.from('the file, ');
        yield Buffer.from('in chunks');
      })()
    );
    if (!sealing.ok) throw new Error('seal');
    const parts: Uint8Array[] = [];
    for await (const part of sealing.val) parts.push(part);
    holding(Buffer.concat(parts));
    const read = await readAttachmentBytes(file, cipher);
    expect(read.ok && Buffer.from(read.val).toString()).toBe('the file, in chunks');
    const wrong = await readAttachmentBytes(file, other);
    expect(!wrong.ok && wrong.err.type).toBe('CONTENT_KEY');
    expect(putObjectStream).not.toHaveBeenCalled();
  });

  it('refuses a file over what is ever held whole, before fetching any of it', async () => {
    holding(Buffer.from('never read'));
    const read = await readAttachmentBytes(
      { ...file, sizeBytes: DIRECT_READ_MAX_BYTES + 1 },
      cipher
    );
    expect(!read.ok && read.err.type).toBe('TOO_LARGE');
    expect(storeMock).not.toHaveBeenCalled();
    const atLimit = await readAttachmentBytes(
      { ...file, sizeBytes: DIRECT_READ_MAX_BYTES },
      cipher
    );
    expect(atLimit.ok).toBe(true);
  });

  it('says why when there is no store, no object, or the store fails', async () => {
    storeMock.mockResolvedValue(err('BLOB_UNCONFIGURED' as never, { message: 'off' }));
    const off = await readAttachmentBytes(file, cipher);
    expect(!off.ok && off.err.type).toBe('UNCONFIGURED');
    holding(null);
    const gone = await readAttachmentBytes(file, cipher);
    expect(!gone.ok && gone.err.type).toBe('NOT_FOUND');
    holding(null, 'PROVIDER_ERROR');
    const failed = await readAttachmentBytes(file, cipher);
    expect(!failed.ok && failed.err.type).toBe('STORE');
  });
});

describe('openAttachmentStream', () => {
  const key = { id: '00000000-0000-4000-8000-00000000c0de', key: Buffer.alloc(32, 3) };
  const cipher = resourceCipher(key);
  const other = resourceCipher({ id: '00000000-0000-4000-8000-00000000beef', key: key.key });
  /** Small chunks, so a few kilobytes are many of them. */
  const CHUNK = 1_000;
  const content = randomBytes(7 * CHUNK + 123);
  const file = { blobKey: 'chat/t/big', sizeBytes: content.byteLength };

  let dir: string;
  let store: BlobStore;
  /** Every range the store was asked for, as [offset, length]. */
  let asked: Array<[number, number]>;

  async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
    for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
  }
  async function collect(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
    const parts: Uint8Array[] = [];
    for await (const part of source) parts.push(part);
    return Buffer.concat(parts);
  }
  /** Stores `bytes` under `blobKey` sealed in chunks, as an upload will. */
  async function storeSealed(blobKey: string, bytes: Uint8Array): Promise<Buffer> {
    const sealed = await collect(sealFileStream(cut(bytes, 777), key.id, key.key, CHUNK));
    await store.putObject(blobKey, sealed, 'application/octet-stream');
    return sealed;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    dir = await mkdtemp(path.join(os.tmpdir(), 'renkei-attachments-'));
    const local = createLocalBlobStore({ provider: 'local', dir });
    asked = [];
    store = {
      ...local,
      getObjectRange: (blobKey, offset, length) => {
        asked.push([offset, length]);
        return local.getObjectRange(blobKey, offset, length);
      },
    };
    storeMock.mockResolvedValue(ok(store));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('streams the whole of a file sealed in chunks', async () => {
    await storeSealed(file.blobKey, content);
    const opened = await openAttachmentStream(file, cipher);
    if (!opened.ok) throw new Error(`expected ok: ${opened.err.type}`);
    expect(opened.val.length).toBe(content.byteLength);
    expect((await collect(opened.val.body)).equals(content)).toBe(true);
  });

  it('streams a range of it, fetching only the chunks the range touches', async () => {
    const sealed = await storeSealed(file.blobKey, content);
    for (const [start, end] of [
      [0, 0],
      [CHUNK - 1, CHUNK],
      [2 * CHUNK + 5, 4 * CHUNK + 5],
      [7 * CHUNK, content.byteLength - 1],
    ]) {
      asked = [];
      const opened = await openAttachmentStream(file, cipher, { start, end });
      if (!opened.ok) throw new Error(`expected ok: ${opened.err.type}`);
      expect(opened.val.length).toBe(end - start + 1);
      expect((await collect(opened.val.body)).equals(content.subarray(start, end + 1))).toBe(true);
      // The header's worth from the front, then the chunks and no more.
      const fetched = asked[1][1];
      const chunks = Math.floor(end / CHUNK) - Math.floor(start / CHUNK) + 1;
      expect(asked).toHaveLength(2);
      expect(fetched).toBeLessThanOrEqual(chunks * (CHUNK + 16));
      expect(fetched).toBeLessThan(sealed.byteLength);
    }
  });

  it('streams an empty file sealed in chunks as nothing', async () => {
    await storeSealed('chat/t/empty', new Uint8Array(0));
    const opened = await openAttachmentStream({ blobKey: 'chat/t/empty', sizeBytes: 0 }, cipher);
    if (!opened.ok) throw new Error(`expected ok: ${opened.err.type}`);
    expect(opened.val.length).toBe(0);
    expect((await collect(opened.val.body)).byteLength).toBe(0);
  });

  it('reads a file sealed in one pass, or in the clear, whole and cuts the range from it', async () => {
    const sealed = cipher.sealBytes(content);
    if (!sealed.ok) throw new Error('seal');
    await store.putObject('chat/t/one-pass', sealed.val, 'application/octet-stream');
    await store.putObject('chat/t/clear', content, 'application/octet-stream');
    for (const blobKey of ['chat/t/one-pass', 'chat/t/clear']) {
      const row = { blobKey, sizeBytes: content.byteLength };
      const whole = await openAttachmentStream(row, cipher);
      if (!whole.ok) throw new Error(`expected ok: ${whole.err.type}`);
      expect((await collect(whole.val.body)).equals(content)).toBe(true);
      const part = await openAttachmentStream(row, cipher, { start: 100, end: 2_099 });
      if (!part.ok) throw new Error(`expected ok: ${part.err.type}`);
      expect(part.val.length).toBe(2_000);
      expect((await collect(part.val.body)).equals(content.subarray(100, 2_100))).toBe(true);
    }
  });

  it('says CONTENT_KEY before any byte for another key or no key', async () => {
    await storeSealed(file.blobKey, content);
    const wrong = await openAttachmentStream(file, other);
    expect(!wrong.ok && wrong.err.type).toBe('CONTENT_KEY');
    expect(!wrong.ok && wrong.err.message).toMatch(/another key \(00000000…\)/);
    const none = await openAttachmentStream(file, unavailableCipher('delegation'));
    expect(!none.ok && none.err.type).toBe('CONTENT_KEY');
  });

  it('stops with an error, not a short file, when a chunk was changed or the file cut', async () => {
    const sealed = await storeSealed(file.blobKey, content);
    const changed = Buffer.from(sealed);
    changed[changed.byteLength - 600] ^= 0x01;
    await store.putObject(file.blobKey, changed, 'application/octet-stream');
    const opened = await openAttachmentStream(file, cipher);
    if (!opened.ok) throw new Error(`expected ok: ${opened.err.type}`);
    await expect(collect(opened.val.body)).rejects.toThrow();

    await store.putObject(
      file.blobKey,
      sealed.subarray(0, sealed.byteLength - 2 * (CHUNK + 16)),
      'application/octet-stream'
    );
    const cut = await openAttachmentStream(file, cipher);
    if (!cut.ok) throw new Error(`expected ok: ${cut.err.type}`);
    await expect(collect(cut.val.body)).rejects.toThrow();
  });

  it('says NOT_FOUND for a file the store does not hold, and UNCONFIGURED with no store', async () => {
    const gone = await openAttachmentStream({ blobKey: 'chat/t/missing', sizeBytes: 5 }, cipher);
    expect(!gone.ok && gone.err.type).toBe('NOT_FOUND');
    storeMock.mockResolvedValue(err('BLOB_UNCONFIGURED' as never, { message: 'off' }));
    const off = await openAttachmentStream(file, cipher);
    expect(!off.ok && off.err.type).toBe('UNCONFIGURED');
  });
});
