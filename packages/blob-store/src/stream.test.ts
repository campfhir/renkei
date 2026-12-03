/**
 * Streamed writes: an object of unknown length, written without being
 * held whole; an object written in blocks, in any order; and a range of
 * an object read back. The local backend always; Azure when BLOB_LIVE_AZURE_ENDPOINT
 * names an Azurite (or a real account's) endpoint:
 *
 *   docker run -p 10000:10000 mcr.microsoft.com/azure-storage/azurite azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck
 *   BLOB_LIVE_AZURE_ENDPOINT=http://127.0.0.1:10000/devstoreaccount1 pnpm test stream
 */

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAzureBlobStore } from './azure';
import type { BlobStore } from './contract';
import { createLocalBlobStore } from './local';

// Azurite's published development account; not a secret.
const AZURITE_ACCOUNT = 'devstoreaccount1';
const AZURITE_KEY =
  'Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==';

/** `total` bytes of a repeating pattern, handed over in uneven chunks. */
async function* pattern(total: number, chunk: number): AsyncGenerator<Uint8Array> {
  let sent = 0;
  while (sent < total) {
    const size = Math.min(chunk, total - sent);
    const part = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) part[index] = (sent + index) % 251;
    sent += size;
    yield part;
  }
}

/** The bytes `pattern` gives from `offset`, for comparing with what was read. */
function expected(offset: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = (offset + index) % 251;
  return bytes;
}

/** `pattern`, but starting where block `index` of `blockBytes` starts. */
async function* block(index: number, blockBytes: number, length: number) {
  yield* cut(expected(index * blockBytes, length), 70_001);
}

async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}

async function read(store: BlobStore, key: string, offset: number, length: number) {
  const range = await store.getObjectRange(key, offset, length);
  if (!range.ok) throw new Error(`expected ok: ${range.err.type}`);
  return {
    contentLength: range.val.contentLength,
    bytes: new Uint8Array(await new Response(range.val.body).arrayBuffer()),
  };
}

async function* failing(): AsyncGenerator<Uint8Array> {
  yield new Uint8Array([1, 2, 3]);
  throw new Error('the source went away');
}

function streamedWrites(
  name: string,
  make: () => Promise<{ store: BlobStore; done: () => Promise<void> }>
) {
  describe(`a streamed write to the ${name} store`, () => {
    let store: BlobStore;
    let done: () => Promise<void>;
    beforeEach(async () => {
      ({ store, done } = await make());
    });
    afterEach(async () => {
      await done();
    });

    it('writes an object larger than one block and reads back the same bytes', async () => {
      // Twenty megabytes: three blocks on Azure, the last one short.
      const total = 20 * 1_048_576 + 17;
      const key = 'sandbox-archives/test/big.tar.zst';
      const put = await store.putObjectStream(key, pattern(total, 1_000_003), 'application/zstd');
      if (!put.ok) throw new Error(`expected ok: ${put.err}`);
      expect(put.val.sizeBytes).toBe(total);

      const read = await store.getObject(key);
      if (!read.ok) throw new Error('expected ok');
      expect(read.val.bytes.byteLength).toBe(total);
      expect(read.val.contentType).toBe('application/zstd');
      let same = true;
      for (let index = 0; index < total; index += 104_729) {
        if (read.val.bytes[index] !== index % 251) same = false;
      }
      expect(same).toBe(true);
      expect(read.val.bytes[total - 1]).toBe((total - 1) % 251);
      await store.deleteObject(key);
    }, 120_000);

    it('writes an empty object from an empty stream', async () => {
      const key = 'sandbox-archives/test/empty';
      const put = await store.putObjectStream(key, pattern(0, 1), 'application/zstd');
      if (!put.ok) throw new Error(`expected ok: ${put.err}`);
      expect(put.val.sizeBytes).toBe(0);
      const read = await store.getObject(key);
      if (!read.ok) throw new Error('expected ok');
      expect(read.val.bytes.byteLength).toBe(0);
      await store.deleteObject(key);
    });

    it('leaves what was there when the stream fails half way', async () => {
      const key = 'sandbox-archives/test/kept';
      await store.putObject(key, new TextEncoder().encode('the earlier archive'), 'text/plain');
      const put = await store.putObjectStream(key, failing(), 'application/zstd');
      expect(put.ok).toBe(false);
      const read = await store.getObject(key);
      if (!read.ok) throw new Error('expected ok');
      expect(new TextDecoder().decode(read.val.bytes)).toBe('the earlier archive');
      await store.deleteObject(key);
    });
  });

  describe(`an object written in blocks to the ${name} store`, () => {
    let store: BlobStore;
    let done: () => Promise<void>;
    beforeEach(async () => {
      ({ store, done } = await make());
    });
    afterEach(async () => {
      await done();
    });

    const BLOCK = 300_000;
    const LAST = 12_345;
    const total = 2 * BLOCK + LAST;

    it('is the blocks in order, whatever order they were put in', async () => {
      const key = 'uploads/test/in-blocks';
      // The last block first, as parts sent side by side arrive.
      for (const index of [2, 0, 1]) {
        const length = index === 2 ? LAST : BLOCK;
        const put = await store.putBlock(key, index, block(index, BLOCK, length), length);
        if (!put.ok) throw new Error(`expected ok: ${put.err.message}`);
      }
      // Nothing is under the key until the commit.
      const before = await store.getObject(key);
      expect(!before.ok && before.err.type).toBe('NOT_FOUND');

      const committed = await store.commitBlocks(key, 3, 'application/octet-stream');
      if (!committed.ok) throw new Error(`expected ok: ${committed.err.message}`);
      const whole = await store.getObject(key);
      if (!whole.ok) throw new Error('expected ok');
      expect(whole.val.contentType).toBe('application/octet-stream');
      expect(Buffer.from(whole.val.bytes).equals(Buffer.from(expected(0, total)))).toBe(true);
      await store.deleteObject(key);
    }, 60_000);

    it('takes a block put again in place of the one before it', async () => {
      const key = 'uploads/test/put-again';
      const wrong = new Uint8Array(BLOCK).fill(7);
      await store.putBlock(key, 0, cut(wrong, 50_000), BLOCK);
      await store.putBlock(key, 0, block(0, BLOCK, BLOCK), BLOCK);
      await store.putBlock(key, 1, block(1, BLOCK, LAST), LAST);
      const committed = await store.commitBlocks(key, 2, 'application/octet-stream');
      expect(committed.ok).toBe(true);
      const whole = await store.getObject(key);
      if (!whole.ok) throw new Error('expected ok');
      expect(Buffer.from(whole.val.bytes).equals(Buffer.from(expected(0, BLOCK + LAST)))).toBe(
        true
      );
      await store.deleteObject(key);
    }, 60_000);

    it('stages nothing from a block that ends short, runs long or fails', async () => {
      const key = 'uploads/test/bad-blocks';
      const short = await store.putBlock(key, 0, block(0, BLOCK, BLOCK - 1), BLOCK);
      expect(short.ok).toBe(false);
      const long = await store.putBlock(key, 0, block(0, BLOCK, BLOCK + 1), BLOCK);
      expect(long.ok).toBe(false);
      const failed = await store.putBlock(key, 0, failing(), BLOCK);
      expect(failed.ok).toBe(false);
      // No block 0 was staged, so there is nothing to commit.
      const committed = await store.commitBlocks(key, 1, 'application/octet-stream');
      expect(committed.ok).toBe(false);
      expect((await store.getObject(key)).ok).toBe(false);
      await store.discardBlocks(key);
    }, 60_000);

    it('leaves what was under the key when a block is missing at the commit', async () => {
      const key = 'uploads/test/missing-block';
      await store.putObject(key, new TextEncoder().encode('the earlier file'), 'text/plain');
      await store.putBlock(key, 0, block(0, BLOCK, BLOCK), BLOCK);
      const committed = await store.commitBlocks(key, 2, 'application/octet-stream');
      expect(committed.ok).toBe(false);
      const kept = await store.getObject(key);
      if (!kept.ok) throw new Error('expected ok');
      expect(new TextDecoder().decode(kept.val.bytes)).toBe('the earlier file');
      expect((await store.discardBlocks(key)).ok).toBe(true);
      // Discarding again, or where nothing was staged, is not an error.
      expect((await store.discardBlocks(key)).ok).toBe(true);
      expect((await store.discardBlocks('uploads/test/never-staged')).ok).toBe(true);
      await store.deleteObject(key);
    }, 60_000);
  });

  describe(`a range of an object in the ${name} store`, () => {
    let store: BlobStore;
    let done: () => Promise<void>;
    const key = 'uploads/test/ranged';
    const total = 500_000;
    beforeEach(async () => {
      ({ store, done } = await make());
      await store.putObject(key, expected(0, total), 'application/octet-stream');
    });
    afterEach(async () => {
      await store.deleteObject(key);
      await done();
    });

    it('is those bytes, from the start, the middle and the end', async () => {
      for (const [offset, length] of [
        [0, 10],
        [123_456, 100_000],
        [total - 5, 5],
        [0, total],
      ]) {
        const range = await read(store, key, offset, length);
        expect(range.contentLength).toBe(length);
        expect(Buffer.from(range.bytes).equals(Buffer.from(expected(offset, length)))).toBe(true);
      }
    });

    it('stops at the end of the object when asked for more', async () => {
      const range = await read(store, key, total - 100, 1_000);
      expect(range.contentLength).toBe(100);
      expect(Buffer.from(range.bytes).equals(Buffer.from(expected(total - 100, 100)))).toBe(true);
    });

    it('is OUT_OF_RANGE from the end on, and NOT_FOUND for a missing object', async () => {
      const past = await store.getObjectRange(key, total, 10);
      expect(!past.ok && past.err.type).toBe('OUT_OF_RANGE');
      const missing = await store.getObjectRange('uploads/test/missing', 0, 10);
      expect(!missing.ok && missing.err.type).toBe('NOT_FOUND');
    });
  });
}

streamedWrites('local', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'renkei-blobs-'));
  return {
    store: createLocalBlobStore({ provider: 'local', dir }),
    done: async () => {
      // Nothing half-written is left beside the objects.
      const left = await readdir(dir, { recursive: true }).catch(() => []);
      expect(left.filter((name) => name.endsWith('.partial'))).toEqual([]);
      // And no blocks of an object that was committed or discarded.
      expect(left.filter((name) => name.includes('.blocks'))).toEqual([]);
      await rm(dir, { recursive: true, force: true });
    },
  };
});

const endpoint = process.env.BLOB_LIVE_AZURE_ENDPOINT;
if (endpoint) {
  streamedWrites('Azure', async () => ({
    store: createAzureBlobStore({
      provider: 'azure',
      account: process.env.BLOB_LIVE_AZURE_ACCOUNT ?? AZURITE_ACCOUNT,
      key: process.env.BLOB_LIVE_AZURE_KEY ?? AZURITE_KEY,
      container: 'renkei-stream-test',
      endpoint,
    }),
    done: async () => undefined,
  }));
}
