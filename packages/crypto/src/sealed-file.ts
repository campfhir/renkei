/**
 * why: the `renc2b` buffer (keys.ts) is a single AES-256-GCM pass: nothing of
 * it can be released until its last byte is checked, so a file is held whole to
 * seal it and whole to open it. `renc3b` is a header and a run of chunks, each
 * sealed and checked on its own, so a file of any size moves in the memory of
 * one chunk (docs/streaming-uploads-design.md):
 *
 *   header   magic `renc3b\0` · key id length (1 byte) · key id · salt (32)
 *            · chunk size (4 bytes, big-endian)
 *   chunk i  ciphertext of up to <chunk size> bytes · tag (16)
 *
 * security: the FILE KEY is HKDF-SHA256 of the resource key with the header's
 * salt (and the header as its info), so every file has a key of its own and a
 * chunk's nonce can be its place in the file: an 11-byte big-endian counter and
 * one last byte, 1 on the file's final chunk and 0 on every other. The header
 * is the associated data of every chunk. A file cut short therefore fails to
 * open (its last chunk does not say it is the last), and so does one whose
 * chunks were dropped, repeated or reordered, or whose header was changed.
 *
 * invariant: every chunk but the last is exactly the chunk size, so chunk `i`
 * starts at a known offset: a part of an upload seals without the rest of the
 * file, and a reader can start in the middle. The last chunk is shorter or
 * full, and is empty only when the file is.
 */

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { DecryptionError } from './secretbox';

export const SEALED_FILE_MAGIC = Buffer.from('renc3b\0', 'latin1');
/** invariant: the default chunk size; a caller may name another. */
export const SEALED_FILE_CHUNK_BYTES = 1_048_576;
/** security: a reader holds one chunk, and the header came from storage. */
const MAX_CHUNK_BYTES = 64 * 1_048_576;
const SALT_LENGTH = 32;
const TAG_LENGTH = 16;
const NONCE_LENGTH = 12;
const FILE_KEY_INFO = 'renkei sealed file v3';
/**
 * invariant: the longest a header can be (a 255-byte key id): what to read from
 * the front of a stored file to have it whole.
 */
export const SEALED_FILE_HEADER_MAX_BYTES =
  SEALED_FILE_MAGIC.byteLength + 1 + 255 + SALT_LENGTH + 4;

export interface SealedFileHeader {
  keyId: string;
  salt: Buffer;
  chunkBytes: number;
  /** invariant: the header as it is stored, and the associated data of every chunk. */
  bytes: Buffer;
}

export function isSealedFile(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= SEALED_FILE_MAGIC.byteLength &&
    Buffer.from(bytes.buffer, bytes.byteOffset, SEALED_FILE_MAGIC.byteLength).equals(
      SEALED_FILE_MAGIC
    )
  );
}

export function newSealedFileHeader(
  keyId: string,
  chunkBytes: number = SEALED_FILE_CHUNK_BYTES
): SealedFileHeader {
  const id = Buffer.from(keyId, 'utf8');
  if (id.byteLength === 0 || id.byteLength > 255) {
    throw new RangeError('resource key id must be 1 to 255 bytes');
  }
  if (!Number.isInteger(chunkBytes) || chunkBytes < 1 || chunkBytes > MAX_CHUNK_BYTES) {
    throw new RangeError(`chunk size must be 1 to ${MAX_CHUNK_BYTES} bytes`);
  }
  const salt = randomBytes(SALT_LENGTH);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(chunkBytes);
  return {
    keyId,
    salt,
    chunkBytes,
    bytes: Buffer.concat([SEALED_FILE_MAGIC, Buffer.from([id.byteLength]), id, salt, size]),
  };
}

/** invariant: null until the key id's length is there. */
export function sealedFileHeaderLength(start: Uint8Array): number | null {
  if (!isSealedFile(start)) return null;
  const idLength = start[SEALED_FILE_MAGIC.byteLength];
  if (idLength === undefined || idLength === 0) return null;
  return SEALED_FILE_MAGIC.byteLength + 1 + idLength + SALT_LENGTH + 4;
}

/** invariant: null when the bytes do not start with a whole, sane header. */
export function parseSealedFileHeader(bytes: Uint8Array): SealedFileHeader | null {
  const length = sealedFileHeaderLength(bytes);
  if (length === null || bytes.byteLength < length) return null;
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, length);
  let at = SEALED_FILE_MAGIC.byteLength + 1;
  const idLength = length - at - SALT_LENGTH - 4;
  const keyId = header.subarray(at, at + idLength).toString('utf8');
  at += idLength;
  const salt = header.subarray(at, at + SALT_LENGTH);
  at += SALT_LENGTH;
  const chunkBytes = header.readUInt32BE(at);
  if (chunkBytes < 1 || chunkBytes > MAX_CHUNK_BYTES) return null;
  return { keyId, salt: Buffer.from(salt), chunkBytes, bytes: Buffer.from(header) };
}

/** invariant: an empty file is one empty chunk. */
export function sealedFileChunkCount(header: SealedFileHeader, plainBytes: number): number {
  return Math.max(1, Math.ceil(plainBytes / header.chunkBytes));
}

/** invariant: header and tags included. */
export function sealedFileLength(header: SealedFileHeader, plainBytes: number): number {
  return (
    header.bytes.byteLength + plainBytes + sealedFileChunkCount(header, plainBytes) * TAG_LENGTH
  );
}

/** invariant: null when no file seals to that length. */
export function plainFileLength(header: SealedFileHeader, sealedBytes: number): number | null {
  const body = sealedBytes - header.bytes.byteLength;
  if (body < TAG_LENGTH) return null;
  const whole = header.chunkBytes + TAG_LENGTH;
  const rest = body % whole;
  const full = (body - rest) / whole;
  // why: nothing left over means the last chunk is a full one.
  if (rest === 0) return full * header.chunkBytes;
  if (rest < TAG_LENGTH) return null;
  // invariant: an empty last chunk is the empty file's, and no other's.
  if (rest === TAG_LENGTH && full > 0) return null;
  return full * header.chunkBytes + rest - TAG_LENGTH;
}

export interface SealedFileSpan {
  /** invariant: `chunkCount` is the whole file's, not the span's. */
  firstChunk: number;
  chunkCount: number;
  /**
   * invariant: the span in the stored file, from the start of its first chunk
   * to the end of its last.
   */
  offset: number;
  length: number;
  /** invariant: how many opened bytes of the first chunk come before `start`. */
  skip: number;
}

/** invariant: `start` and `end` are both included. The caller keeps the range inside the file. */
export function sealedFileSpan(
  header: SealedFileHeader,
  plainBytes: number,
  start: number,
  end: number
): SealedFileSpan {
  if (start < 0 || end < start || end >= plainBytes) {
    throw new RangeError('the range is not inside the file');
  }
  const whole = header.chunkBytes + TAG_LENGTH;
  const firstChunk = Math.floor(start / header.chunkBytes);
  const lastChunk = Math.floor(end / header.chunkBytes);
  const body = sealedFileLength(header, plainBytes) - header.bytes.byteLength;
  return {
    firstChunk,
    chunkCount: sealedFileChunkCount(header, plainBytes),
    offset: header.bytes.byteLength + firstChunk * whole,
    length: Math.min((lastChunk + 1) * whole, body) - firstChunk * whole,
    skip: start - firstChunk * header.chunkBytes,
  };
}

/** why: derive it once per file, not per chunk. */
export function sealedFileKey(header: SealedFileHeader, key: Buffer): Buffer {
  const info = Buffer.concat([Buffer.from(FILE_KEY_INFO, 'utf8'), Buffer.from([0]), header.bytes]);
  return Buffer.from(hkdfSync('sha256', key, header.salt, info, 32));
}

function nonceOf(index: number, final: boolean): Buffer {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('chunk index out of range');
  const nonce = Buffer.alloc(NONCE_LENGTH);
  nonce.writeUInt32BE(Math.floor(index / 0x1_0000_0000), 3);
  nonce.writeUInt32BE(index % 0x1_0000_0000, 7);
  nonce[NONCE_LENGTH - 1] = final ? 1 : 0;
  return nonce;
}

export function sealFileChunk(
  header: SealedFileHeader,
  fileKey: Buffer,
  index: number,
  final: boolean,
  plain: Uint8Array
): Buffer {
  if (plain.byteLength > header.chunkBytes || (!final && plain.byteLength !== header.chunkBytes)) {
    throw new RangeError('a chunk is the chunk size, or shorter when it is the last');
  }
  const cipher = createCipheriv('aes-256-gcm', fileKey, nonceOf(index, final));
  cipher.setAAD(header.bytes);
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

export function openFileChunk(
  header: SealedFileHeader,
  fileKey: Buffer,
  index: number,
  final: boolean,
  sealed: Uint8Array
): Result<Buffer, 'DECRYPTION_ERROR'> {
  if (sealed.byteLength < TAG_LENGTH || sealed.byteLength > header.chunkBytes + TAG_LENGTH) {
    return err('DECRYPTION_ERROR' as const, { message: 'the chunk is not a sealed chunk' });
  }
  const buffer = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  const body = buffer.subarray(0, buffer.byteLength - TAG_LENGTH);
  try {
    const decipher = createDecipheriv('aes-256-gcm', fileKey, nonceOf(index, final));
    decipher.setAAD(header.bytes);
    decipher.setAuthTag(buffer.subarray(buffer.byteLength - TAG_LENGTH));
    return ok(Buffer.concat([decipher.update(body), decipher.final()]));
  } catch (cause) {
    return err('DECRYPTION_ERROR' as const, {
      message: `chunk ${index} could not be opened (wrong key, or the file was cut short or changed)`,
      cause,
    });
  }
}

/**
 * invariant: pieces of exactly `size` bytes, the last one shorter or full. An
 * empty source is one empty last piece.
 *
 * why: a piece is held back until the next byte or the end says whether it was
 * the last.
 */
async function* inPieces(
  source: AsyncIterable<Uint8Array>,
  size: number
): AsyncGenerator<{ piece: Buffer; final: boolean }> {
  let held: Buffer | null = null;
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  for await (const chunk of source) {
    let rest = chunk;
    while (rest.byteLength > 0) {
      if (held) {
        yield { piece: held, final: false };
        held = null;
      }
      const take = Math.min(rest.byteLength, size - pendingBytes);
      pending.push(rest.subarray(0, take));
      pendingBytes += take;
      rest = rest.subarray(take);
      if (pendingBytes === size) {
        held = Buffer.concat(pending, size);
        pending = [];
        pendingBytes = 0;
      }
    }
  }
  if (held && pendingBytes > 0) {
    yield { piece: held, final: false };
    held = null;
  }
  yield { piece: held ?? Buffer.concat(pending, pendingBytes), final: true };
}

export async function* sealFileStream(
  source: AsyncIterable<Uint8Array>,
  keyId: string,
  key: Buffer,
  chunkBytes: number = SEALED_FILE_CHUNK_BYTES
): AsyncGenerator<Buffer> {
  const header = newSealedFileHeader(keyId, chunkBytes);
  const fileKey = sealedFileKey(header, key);
  yield header.bytes;
  let index = 0;
  for await (const { piece, final } of inPieces(source, header.chunkBytes)) {
    yield sealFileChunk(header, fileKey, index, final, piece);
    index += 1;
  }
}

/**
 * invariant: `source` is the plain bytes from the start of chunk `firstChunk`
 * on, and `final` says whether it runs to the file's end. The header is not
 * part of what comes out; whoever stores chunk 0 puts it in front. A run that
 * is not the file's last must be whole chunks: one that ends part way through a
 * chunk throws `RangeError`.
 */
export async function* sealFileChunks(
  source: AsyncIterable<Uint8Array>,
  header: SealedFileHeader,
  key: Buffer,
  firstChunk: number,
  final: boolean
): AsyncGenerator<Buffer> {
  const fileKey = sealedFileKey(header, key);
  let index = firstChunk;
  for await (const { piece, final: last } of inPieces(source, header.chunkBytes)) {
    yield sealFileChunk(header, fileKey, index, final && last, piece);
    index += 1;
  }
}

/**
 * security: nothing of a chunk is handed on before its tag is checked.
 *
 * invariant: throws `DecryptionError` where it stops: bytes that are not a
 * sealed file, a file sealed under another key (the message says which), a
 * wrong key, a changed chunk, or a file that ends before its last chunk.
 */
export async function* openFileStream(
  sealed: AsyncIterable<Uint8Array>,
  keyId: string,
  key: Buffer
): AsyncGenerator<Buffer> {
  const iterator = sealed[Symbol.asyncIterator]();

  let start: Buffer = Buffer.alloc(0);
  let header: SealedFileHeader | null = null;
  for (;;) {
    const next = await iterator.next();
    if (next.done) break;
    start = Buffer.concat([start, next.value]);
    if (start.byteLength >= SEALED_FILE_MAGIC.byteLength && !isSealedFile(start)) break;
    const length = sealedFileHeaderLength(start);
    if (length === null || start.byteLength < length) continue;
    header = parseSealedFileHeader(start);
    break;
  }
  if (!header) {
    await iterator.return?.();
    throw new DecryptionError('the bytes are not a renc3b sealed file');
  }
  if (header.keyId !== keyId) {
    await iterator.return?.();
    throw new DecryptionError(`the file is sealed under key ${header.keyId}, not ${keyId}`);
  }
  const fileKey = sealedFileKey(header, key);
  const afterHeader = start.subarray(header.bytes.byteLength);
  const rest = async function* (): AsyncGenerator<Uint8Array> {
    try {
      if (afterHeader.byteLength > 0) yield afterHeader;
      for (;;) {
        const next = await iterator.next();
        if (next.done) return;
        yield next.value;
      }
    } finally {
      await iterator.return?.();
    }
  };

  let index = 0;
  for await (const { piece, final } of inPieces(rest(), header.chunkBytes + TAG_LENGTH)) {
    const opened = openFileChunk(header, fileKey, index, final, piece);
    if (!opened.ok) throw new DecryptionError(opened.err.message ?? 'the file could not be opened');
    if (opened.val.byteLength > 0) yield opened.val;
    index += 1;
  }
}

/**
 * invariant: `sealed` is the stored bytes from the start of chunk `firstChunk`
 * on, as many whole chunks as the caller wants (`sealedFileSpan`), of a file of
 * `chunkCount` chunks under `header`. Throws `DecryptionError` as
 * `openFileStream` does, and when the bytes stop in the middle of a chunk.
 */
export async function* openFileChunks(
  sealed: AsyncIterable<Uint8Array>,
  header: SealedFileHeader,
  key: Buffer,
  firstChunk: number,
  chunkCount: number
): AsyncGenerator<Buffer> {
  const fileKey = sealedFileKey(header, key);
  let index = firstChunk;
  for await (const { piece } of inPieces(sealed, header.chunkBytes + TAG_LENGTH)) {
    const opened = openFileChunk(header, fileKey, index, index === chunkCount - 1, piece);
    if (!opened.ok) throw new DecryptionError(opened.err.message ?? 'the file could not be opened');
    if (opened.val.byteLength > 0) yield opened.val;
    index += 1;
  }
}
