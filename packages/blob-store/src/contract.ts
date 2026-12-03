/**
 * The object-store contract the chat's attachments live behind.
 *
 * Deliberately few verbs and a container check: a chat upload is a whole
 * file already in memory (capped by the org's attachment limit before it
 * is read), every read either wants the whole file (text extraction,
 * staging into the sandbox) or a stream to forward to a browser, and
 * deletion is what retention does. The one streamed write is for what is
 * never held whole: a sandbox's archive (docs/sandbox-orchestrator-design.md),
 * which is as large as what the sandbox held. An object too large for one
 * request is written in blocks, in any order and any of them again, and
 * read back a range at a time (docs/streaming-uploads-design.md). Signed
 * URLs are absent on purpose — downloads always go through the app under
 * a session check, so a link can never outlive the access that minted it.
 *
 * Backends are chosen by configuration (`BLOB_STORE_PROVIDER`), and each
 * speaks its provider's HTTP API directly over fetch — the same stance as
 * the LLM adapters: no SDK's agenda becomes the platform's.
 */

import type { Result } from '@campfhir/safe-functions/types';

export type BlobError =
  'BLOB_UNCONFIGURED' | 'NOT_FOUND' | 'OUT_OF_RANGE' | 'AUTH' | 'NETWORK' | 'PROVIDER_ERROR';

export interface BlobObject {
  bytes: Uint8Array;
  contentType: string | null;
}

export interface BlobObjectStream {
  body: ReadableStream<Uint8Array>;
  contentType: string | null;
  contentLength: number | null;
}

export interface BlobStore {
  /** Which backend this is, for logs and the health page. */
  readonly provider: string;
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<Result<void, BlobError>>;
  /**
   * Write an object of unknown length from a stream, never holding more
   * than a block of it in memory; answers how many bytes were written.
   * The object appears whole or not at all: a stream that fails half way
   * leaves nothing under the key (and whatever was there before stays).
   */
  putObjectStream(
    key: string,
    body: AsyncIterable<Uint8Array>,
    contentType: string
  ): Promise<Result<{ sizeBytes: number }, BlobError>>;
  /**
   * Stage block `index` of an object that is being written in blocks: the
   * whole of `body`, which is exactly `length` bytes, passed on as it
   * arrives. Blocks go in any order, and a block put again replaces the
   * one staged before it. Nothing shows under the key until
   * `commitBlocks`; a body that ends short, runs long or fails stages
   * nothing.
   */
  putBlock(
    key: string,
    index: number,
    body: AsyncIterable<Uint8Array>,
    length: number
  ): Promise<Result<void, BlobError>>;
  /**
   * Make blocks 0 to `count - 1`, in that order, the object. It appears
   * whole or not at all: with a block missing nothing is written and what
   * was under the key stays.
   */
  commitBlocks(key: string, count: number, contentType: string): Promise<Result<void, BlobError>>;
  /**
   * Drop the blocks staged under a key and never committed. Idempotent,
   * and the object under the key, if there is one, is not touched.
   */
  discardBlocks(key: string): Promise<Result<void, BlobError>>;
  getObject(key: string): Promise<Result<BlobObject, BlobError>>;
  getObjectStream(key: string): Promise<Result<BlobObjectStream, BlobError>>;
  /**
   * `length` bytes of an object from `offset`, or as many as there are
   * when it ends sooner; `contentLength` says how many. An offset at or
   * past its end is `OUT_OF_RANGE`.
   */
  getObjectRange(
    key: string,
    offset: number,
    length: number
  ): Promise<Result<BlobObjectStream, BlobError>>;
  /** Idempotent: a missing object is `NOT_FOUND`, never a thrown error. */
  deleteObject(key: string): Promise<Result<void, BlobError>>;
  /**
   * Make sure the container/bucket exists. Idempotent; the store calls it
   * lazily before the first write so a fresh deployment needs no init job.
   */
  ensureContainer(): Promise<Result<void, BlobError>>;
}
