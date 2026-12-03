/**
 * A file written to the store in parts: the parts, in any order, sealed
 * into blocks that together are the sealed file; a part that is the
 * wrong length, has no key, or belongs to an upload given up stores
 * nothing; and a commit done twice is still done.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createLocalBlobStore, type BlobStore } from '@renkei/blob-store';
import { newSealedFileHeader, openFileStream } from '@renkei/crypto';
import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
  type UploadRecord,
} from '@renkei/db';
import { commitUploadBlocks, sealPartWith, storeUploadPart } from './parts';
import { partCountFor, partLength } from './plan';

const MIB = 1_048_576;
const KEY = randomBytes(32);
const KEY_ID = 'key-1';

let store: MemoryDataStore;
let blobs: BlobStore;
let dir: string;

beforeEach(() => {
  store = createMemoryDataStore();
  registerDataStore(store);
  dir = mkdtempSync(path.join(tmpdir(), 'uploads-'));
  blobs = createLocalBlobStore({ provider: 'local', dir });
});
afterEach(() => {
  resetDataStore();
  rmSync(dir, { recursive: true, force: true });
});

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

/** An open upload of `sizeBytes` in megabyte parts. */
async function started(sizeBytes: number): Promise<UploadRecord> {
  const id = randomUUID();
  await store.uploads.start({
    id,
    ownerSubject: 'ann',
    artifactId: randomUUID(),
    chatId: null,
    projectId: null,
    mode: null,
    keyKind: 'artifact',
    blobKey: `chat/test/${id}`,
    filename: 'scan.bin',
    contentType: 'application/octet-stream',
    sizeBytes,
    partBytes: MIB,
    partCount: partCountFor(sizeBytes, MIB),
    header: newSealedFileHeader(KEY_ID).bytes.toString('base64'),
    expiresAt: new Date(Date.now() + 60_000),
  });
  const upload = await store.uploads.get(id);
  if (!upload) throw new Error('the upload was not kept');
  return upload;
}

const seal = sealPartWith(KEY_ID, KEY);
const part = (plain: Buffer, upload: UploadRecord, index: number) =>
  plain.subarray(index * MIB, index * MIB + (partLength(upload, index) ?? 0));

/** The stored blob, opened with the key. */
async function opened(blobKey: string): Promise<Buffer> {
  const object = await blobs.getObject(blobKey);
  if (!object.ok) throw new Error(object.err.message);
  const chunks: Uint8Array[] = [];
  for await (const chunk of openFileStream(once(object.val.bytes), KEY_ID, KEY)) chunks.push(chunk);
  return Buffer.concat(chunks);
}

it('parts stored in any order, one of them twice, commit to the file that was sent', async () => {
  const plain = randomBytes(2 * MIB + 4321);
  const upload = await started(plain.byteLength);
  for (const index of [2, 0, 1, 1]) {
    const bytes = part(plain, upload, index);
    expect(
      await storeUploadPart(blobs, upload, index, bytes.byteLength, once(bytes), seal)
    ).toEqual({ ok: true });
  }
  expect(await store.uploads.parts(upload.id)).toEqual([0, 1, 2]);
  expect(await commitUploadBlocks(blobs, upload)).toEqual({ ok: true });
  expect((await opened(upload.blobKey)).equals(plain)).toBe(true);
  // A second commit finds no blocks and the blob there: still done.
  expect(await commitUploadBlocks(blobs, upload)).toEqual({ ok: true });
});

it('a part of the wrong length, or of no such number, stores nothing', async () => {
  const upload = await started(MIB + 10);
  expect(await storeUploadPart(blobs, upload, 5, 10, once(Buffer.alloc(10)), seal)).toEqual({
    ok: false,
    why: 'no-part',
  });
  expect(await storeUploadPart(blobs, upload, 1, 9, once(Buffer.alloc(9)), seal)).toEqual({
    ok: false,
    why: 'part-size',
    length: 10,
  });
  expect(await storeUploadPart(blobs, upload, 1, 10, null, seal)).toMatchObject({
    why: 'part-size',
  });
  expect(await store.uploads.parts(upload.id)).toEqual([]);
});

it('a body shorter than it said is the sender’s fault, and is not recorded', async () => {
  const upload = await started(MIB + 10);
  expect(await storeUploadPart(blobs, upload, 1, 10, once(Buffer.alloc(4)), seal)).toMatchObject({
    ok: false,
    why: 'cut-short',
  });
  expect(await store.uploads.parts(upload.id)).toEqual([]);
});

it('no key, or the key of another file, seals nothing', async () => {
  const upload = await started(10);
  const bytes = Buffer.alloc(10);
  expect(await storeUploadPart(blobs, upload, 0, 10, once(bytes), null)).toEqual({
    ok: false,
    why: 'key',
  });
  expect(
    await storeUploadPart(blobs, upload, 0, 10, once(bytes), sealPartWith('key-2', KEY))
  ).toEqual({ ok: false, why: 'key' });
});

it('a part for an upload given up meanwhile says so', async () => {
  const upload = await started(10);
  await store.uploads.abandon(upload.id);
  expect(await storeUploadPart(blobs, upload, 0, 10, once(Buffer.alloc(10)), seal)).toEqual({
    ok: false,
    why: 'abandoned',
  });
});

it('a commit with no blocks and no blob fails with why', async () => {
  const upload = await started(10);
  expect(await commitUploadBlocks(blobs, upload)).toMatchObject({ ok: false });
});
