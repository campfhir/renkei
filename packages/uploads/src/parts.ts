/**
 * why: two things write a file to the store in parts and must write alike: the
 * web app, for a file a person sends (apps/web/lib/uploads/uploads.ts), and the
 * transfer worker, for a copy of a stored file under a key of its own
 * (apps/worker/src/handlers/file-transfers.ts). The design is
 * docs/streaming-uploads-design.md.
 *
 * invariant: this does not decide whose upload it is, whether it is still open,
 * or what a failure says to a person. The caller checks the first two and words
 * the third from `why`.
 */

import type { BlobStore } from '@renkei/blob-store';
import {
  parseSealedFileHeader,
  sealedFileLength,
  sealFileChunks,
  type SealedFileHeader,
} from '@renkei/crypto';
import { getDataStore, type UploadRecord } from '@renkei/db';
import { partLength } from './plan';

/** why: sealed bytes carry no type of their own. */
export const SEALED_CONTENT_TYPE = 'application/octet-stream';

/**
 * invariant: the bytes start at chunk `firstChunk`, and `final` says they run
 * to the file's end. Null when there is no key to seal with, or the header
 * names another.
 */
export type SealPart = (
  header: SealedFileHeader,
  source: AsyncIterable<Uint8Array>,
  firstChunk: number,
  final: boolean
) => AsyncIterable<Uint8Array> | null;

/** why: for a caller that holds the key itself (the worker). */
export function sealPartWith(keyId: string, key: Buffer): SealPart {
  return (header, source, firstChunk, final) =>
    header.keyId === keyId ? sealFileChunks(source, header, key, firstChunk, final) : null;
}

export type StorePartFailure =
  | { why: 'no-part' }
  | { why: 'part-size'; length: number }
  | { why: 'header' }
  | { why: 'key' }
  /** invariant: the body ended early, ran long or its connection dropped: the sender's side. */
  | { why: 'cut-short'; detail: string }
  | { why: 'store'; detail: string }
  /** invariant: the upload was given up while the part was on its way. */
  | { why: 'abandoned' };

export type StorePartOutcome = { ok: true } | ({ ok: false } & StorePartFailure);

/**
 * invariant: throws the moment `source` is not exactly `length` bytes, or when
 * the connection it comes over drops. `fault.seen` then says the body was at
 * fault, not the store it was going to.
 */
async function* exactly(
  source: AsyncIterable<Uint8Array>,
  length: number,
  fault: { seen: boolean }
): AsyncGenerator<Uint8Array> {
  let seen = 0;
  try {
    for await (const chunk of source) {
      seen += chunk.byteLength;
      if (seen > length) throw new Error('the part ran past its length');
      yield chunk;
    }
  } catch (error) {
    fault.seen = true;
    throw error;
  }
  if (seen !== length) {
    fault.seen = true;
    throw new Error('the part ended short of its length');
  }
}

async function* after(
  first: Uint8Array,
  rest: AsyncIterable<Uint8Array>
): AsyncGenerator<Uint8Array> {
  yield first;
  yield* rest;
}

/**
 * invariant: a part sent again replaces the block, so a retry is safe. A body
 * that is not exactly the part's length stores nothing.
 */
export async function storeUploadPart(
  store: BlobStore,
  upload: UploadRecord,
  index: number,
  declaredLength: number | null,
  body: AsyncIterable<Uint8Array> | null,
  seal: SealPart | null
): Promise<StorePartOutcome> {
  const length = partLength(upload, index);
  if (length === null) return { ok: false, why: 'no-part' };
  if (declaredLength !== length || body === null) return { ok: false, why: 'part-size', length };
  const header = parseSealedFileHeader(Buffer.from(upload.header, 'base64'));
  if (!header) return { ok: false, why: 'header' };
  // invariant: part n starts at a chunk boundary: a part is a whole number of
  // chunks.
  const firstChunk = index * (upload.partBytes / header.chunkBytes);
  const fault = { seen: false };
  const sealing = seal?.(
    header,
    exactly(body, length, fault),
    firstChunk,
    index === upload.partCount - 1
  );
  if (!sealing) return { ok: false, why: 'key' };
  // why: the header goes in front of the first part's block, so the blocks in
  // order are the sealed file.
  const bare = sealedFileLength(header, length) - header.bytes.byteLength;
  const put =
    index === 0
      ? await store.putBlock(
          upload.blobKey,
          index,
          after(header.bytes, sealing),
          bare + header.bytes.byteLength
        )
      : await store.putBlock(upload.blobKey, index, sealing, bare);
  if (!put.ok) {
    const detail = put.err.message ?? put.err.type;
    return { ok: false, why: fault.seen ? 'cut-short' : 'store', detail };
  }
  if (!(await getDataStore().uploads.recordPart(upload.id, index))) {
    return { ok: false, why: 'abandoned' };
  }
  return { ok: true };
}

/**
 * why: a commit that got this far once and then failed has already made the
 * blob, and committing again finds no blocks: the blob being there is what
 * matters.
 */
export async function commitUploadBlocks(
  store: BlobStore,
  upload: UploadRecord
): Promise<{ ok: true } | { ok: false; detail: string }> {
  const committed = await store.commitBlocks(upload.blobKey, upload.partCount, SEALED_CONTENT_TYPE);
  if (committed.ok) return { ok: true };
  const there = await store.getObjectRange(upload.blobKey, 0, 1);
  if (!there.ok) return { ok: false, detail: committed.err.message ?? committed.err.type };
  await there.val.body.cancel().catch(() => undefined);
  return { ok: true };
}
