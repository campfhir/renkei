/**
 * A file sealed in pieces: it opens to the same bytes however it was cut
 * up on the way in and on the way out, and a file that was cut short,
 * reordered or changed does not open at all.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { DecryptionError } from './secretbox';
import { generateDataKey, isResourceSealedBytes, sealBytesWithResourceKey } from './keys';
import {
  isSealedFile,
  newSealedFileHeader,
  openFileChunk,
  openFileChunks,
  openFileStream,
  parseSealedFileHeader,
  plainFileLength,
  sealFileChunk,
  sealFileChunks,
  sealFileStream,
  sealedFileChunkCount,
  sealedFileHeaderLength,
  sealedFileKey,
  sealedFileLength,
  sealedFileSpan,
  SEALED_FILE_CHUNK_BYTES,
  SEALED_FILE_MAGIC,
} from './sealed-file';

const keyId = randomUUID();
const key = generateDataKey();
/** Small, so a few hundred bytes are many chunks. */
const CHUNK = 64;
const TAG = 16;

/** `bytes` handed over `size` at a time. */
async function* cut(bytes: Uint8Array, size: number): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < bytes.byteLength; at += size) yield bytes.subarray(at, at + size);
}

async function collect(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

function seal(plain: Uint8Array, chunkBytes = CHUNK): Promise<Buffer> {
  return collect(sealFileStream(cut(plain, 37), keyId, key, chunkBytes));
}

function open(sealed: Uint8Array, piece = 41): Promise<Buffer> {
  return collect(openFileStream(cut(sealed, piece), keyId, key));
}

describe('a file sealed in pieces', () => {
  it('opens to the same bytes at every size around a chunk boundary', async () => {
    for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 5 * CHUNK + 9]) {
      const plain = randomBytes(size);
      const sealed = await seal(plain);
      expect((await open(sealed)).equals(plain)).toBe(true);
    }
  });

  it('opens the same however the stored bytes are handed over', async () => {
    const plain = randomBytes(3 * CHUNK + 5);
    const sealed = await seal(plain);
    for (const piece of [1, 7, CHUNK + TAG, sealed.byteLength]) {
      expect((await open(sealed, piece)).equals(plain)).toBe(true);
    }
  });

  it('names its key, starts with its magic and holds nothing in the clear', async () => {
    const plain = Buffer.from('the whole file, '.repeat(20));
    const sealed = await seal(plain);
    expect(isSealedFile(sealed)).toBe(true);
    expect(sealed.subarray(0, SEALED_FILE_MAGIC.byteLength).equals(SEALED_FILE_MAGIC)).toBe(true);
    const header = parseSealedFileHeader(sealed);
    expect(header?.keyId).toBe(keyId);
    expect(header?.chunkBytes).toBe(CHUNK);
    expect(sealedFileHeaderLength(sealed.subarray(0, 8))).toBe(header?.bytes.byteLength);
    expect(sealed.includes(Buffer.from('the whole file'))).toBe(false);
  });

  it('is told apart from the single-pass envelope and from a plain file', async () => {
    const sealed = await seal(Buffer.from('a file'));
    expect(isResourceSealedBytes(sealed)).toBe(false);
    expect(isSealedFile(sealBytesWithResourceKey(Buffer.from('a file'), keyId, key))).toBe(false);
    expect(isSealedFile(Buffer.from('%PDF-1.7'))).toBe(false);
    expect(isSealedFile(new Uint8Array(0))).toBe(false);
  });

  it('seals in one-megabyte chunks unless told otherwise', async () => {
    const sealed = await collect(sealFileStream(cut(Buffer.from('x'), 1), keyId, key));
    expect(parseSealedFileHeader(sealed)?.chunkBytes).toBe(SEALED_FILE_CHUNK_BYTES);
  });

  it('seals two copies of one file to different bytes', async () => {
    const plain = randomBytes(CHUNK);
    expect((await seal(plain)).equals(await seal(plain))).toBe(false);
  });
});

describe('the length of a sealed file', () => {
  const header = newSealedFileHeader(keyId, CHUNK);

  it('is the header, the file, and a tag for each chunk', async () => {
    for (const size of [0, 1, CHUNK, CHUNK + 1, 4 * CHUNK]) {
      const sealed = await seal(randomBytes(size));
      expect(sealed.byteLength).toBe(sealedFileLength(header, size));
      expect(plainFileLength(header, sealed.byteLength)).toBe(size);
    }
    expect(sealedFileChunkCount(header, 0)).toBe(1);
    expect(sealedFileChunkCount(header, CHUNK)).toBe(1);
    expect(sealedFileChunkCount(header, CHUNK + 1)).toBe(2);
  });

  it('has no answer for a length no file seals to', () => {
    const start = header.bytes.byteLength;
    // Less than one tag after the header.
    expect(plainFileLength(header, start)).toBeNull();
    expect(plainFileLength(header, start + TAG - 1)).toBeNull();
    // A full chunk and then part of a tag, or an empty chunk after a full one.
    expect(plainFileLength(header, start + CHUNK + TAG + 3)).toBeNull();
    expect(plainFileLength(header, start + CHUNK + TAG + TAG)).toBeNull();
  });
});

describe('a sealed file that was changed', () => {
  const plain = randomBytes(3 * CHUNK + 5);
  const whole = CHUNK + TAG;

  it('does not open when it is cut short, at a chunk boundary or inside a chunk', async () => {
    const sealed = await seal(plain);
    const start = parseSealedFileHeader(sealed)!.bytes.byteLength;
    await expect(open(sealed.subarray(0, start + 2 * whole))).rejects.toThrow(DecryptionError);
    await expect(open(sealed.subarray(0, start + 2 * whole + 20))).rejects.toThrow(DecryptionError);
    await expect(open(sealed.subarray(0, start))).rejects.toThrow(DecryptionError);
    await expect(open(sealed.subarray(0, 5))).rejects.toThrow(DecryptionError);
  });

  it('hands on the chunks before the damage and then stops', async () => {
    const sealed = await seal(plain);
    const start = parseSealedFileHeader(sealed)!.bytes.byteLength;
    const got: Buffer[] = [];
    const reading = (async () => {
      for await (const part of openFileStream(
        cut(sealed.subarray(0, start + 2 * whole), 41),
        keyId,
        key
      )) {
        got.push(part);
      }
    })();
    await expect(reading).rejects.toThrow(DecryptionError);
    // The first chunk was whole and checked; the second claimed to be the last and was not.
    expect(Buffer.concat(got).equals(plain.subarray(0, CHUNK))).toBe(true);
  });

  it('does not open with its chunks swapped, one dropped, or one repeated', async () => {
    const sealed = await seal(plain);
    const start = parseSealedFileHeader(sealed)!.bytes.byteLength;
    const header = sealed.subarray(0, start);
    const chunk = (index: number) =>
      sealed.subarray(start + index * whole, start + (index + 1) * whole);
    const tail = sealed.subarray(start + 3 * whole);
    const swapped = Buffer.concat([header, chunk(1), chunk(0), chunk(2), tail]);
    const dropped = Buffer.concat([header, chunk(0), chunk(2), tail]);
    const repeated = Buffer.concat([header, chunk(0), chunk(0), chunk(1), chunk(2), tail]);
    for (const changed of [swapped, dropped, repeated]) {
      await expect(open(changed)).rejects.toThrow(DecryptionError);
    }
  });

  it('does not open with a byte flipped in a chunk, a tag or the header', async () => {
    const sealed = await seal(plain);
    const start = parseSealedFileHeader(sealed)!.bytes.byteLength;
    for (const at of [start + 3, start + CHUNK + 2, sealed.byteLength - 1, start - 6]) {
      const changed = Buffer.from(sealed);
      changed[at] ^= 0x01;
      await expect(open(changed)).rejects.toThrow(DecryptionError);
    }
  });

  it('says which key the file wants, and refuses the right id with the wrong key', async () => {
    const sealed = await seal(plain);
    const other = randomUUID();
    await expect(collect(openFileStream(cut(sealed, 41), other, key))).rejects.toThrow(
      `the file is sealed under key ${keyId}, not ${other}`
    );
    await expect(
      collect(openFileStream(cut(sealed, 41), keyId, generateDataKey()))
    ).rejects.toThrow(DecryptionError);
  });

  it('refuses bytes that are not a sealed file, the single-pass envelope included', async () => {
    await expect(open(Buffer.from('%PDF-1.7 a plain file'))).rejects.toThrow(
      'the bytes are not a renc3b sealed file'
    );
    await expect(open(sealBytesWithResourceKey(plain, keyId, key))).rejects.toThrow(
      DecryptionError
    );
    await expect(open(new Uint8Array(0))).rejects.toThrow(DecryptionError);
  });
});

describe('part of a sealed file', () => {
  const plain = randomBytes(5 * CHUNK + 9);

  /** Bytes `start` to `end` of the file, read from storage the way a ranged download does. */
  async function part(sealed: Buffer, start: number, end: number): Promise<Buffer> {
    const header = parseSealedFileHeader(sealed)!;
    const span = sealedFileSpan(header, plain.byteLength, start, end);
    const stored = sealed.subarray(span.offset, span.offset + span.length);
    const opened = await collect(
      openFileChunks(cut(stored, 29), header, key, span.firstChunk, span.chunkCount)
    );
    return opened.subarray(span.skip, span.skip + end - start + 1);
  }

  it('opens from the start, the middle and the end without the rest', async () => {
    const sealed = await seal(plain);
    const last = plain.byteLength - 1;
    for (const [start, end] of [
      [0, 0],
      [0, CHUNK - 1],
      [CHUNK - 1, CHUNK],
      [2 * CHUNK + 3, 4 * CHUNK + 1],
      [5 * CHUNK, last],
      [last, last],
      [0, last],
    ]) {
      expect((await part(sealed, start, end)).equals(plain.subarray(start, end + 1))).toBe(true);
    }
  });

  it('reads only the chunks the range touches', async () => {
    const header = parseSealedFileHeader(await seal(plain))!;
    const span = sealedFileSpan(header, plain.byteLength, CHUNK + 5, 2 * CHUNK + 5);
    expect(span.firstChunk).toBe(1);
    expect(span.chunkCount).toBe(6);
    expect(span.offset).toBe(header.bytes.byteLength + CHUNK + TAG);
    expect(span.length).toBe(2 * (CHUNK + TAG));
    expect(span.skip).toBe(5);
    // The last chunk is short, and the span ends where the file does.
    const tail = sealedFileSpan(header, plain.byteLength, 5 * CHUNK, plain.byteLength - 1);
    expect(tail.length).toBe(9 + TAG);
  });

  it('refuses a range that is not inside the file', async () => {
    const header = newSealedFileHeader(keyId, CHUNK);
    expect(() => sealedFileSpan(header, 100, 0, 100)).toThrow(RangeError);
    expect(() => sealedFileSpan(header, 100, 5, 4)).toThrow(RangeError);
    expect(() => sealedFileSpan(header, 0, 0, 0)).toThrow(RangeError);
  });

  it('does not open when the stored bytes stop inside a chunk, or belong elsewhere', async () => {
    const sealed = await seal(plain);
    const header = parseSealedFileHeader(sealed)!;
    const span = sealedFileSpan(header, plain.byteLength, CHUNK, 3 * CHUNK - 1);
    const stored = sealed.subarray(span.offset, span.offset + span.length);
    const open = (bytes: Buffer, firstChunk: number, wrongKey = key) =>
      collect(openFileChunks(cut(bytes, 29), header, wrongKey, firstChunk, span.chunkCount));
    await expect(open(stored.subarray(0, stored.byteLength - 3), 1)).rejects.toThrow(
      DecryptionError
    );
    // The right bytes read as if they started one chunk later.
    await expect(open(stored, 2)).rejects.toThrow(DecryptionError);
    await expect(open(stored, 1, generateDataKey())).rejects.toThrow(DecryptionError);
    await expect(open(Buffer.alloc(0), 1)).rejects.toThrow(DecryptionError);
  });
});

describe('one chunk of a sealed file', () => {
  const header = newSealedFileHeader(keyId, CHUNK);
  const fileKey = sealedFileKey(header, key);

  it('seals on its own, so a part of a file needs none of the rest', async () => {
    // The file sealed chunk by chunk, out of order, as an upload's parts arrive.
    const plain = randomBytes(2 * CHUNK + 10);
    const pieces = [
      plain.subarray(0, CHUNK),
      plain.subarray(CHUNK, 2 * CHUNK),
      plain.subarray(2 * CHUNK),
    ];
    const last = sealFileChunk(header, fileKey, 2, true, pieces[2]);
    const first = sealFileChunk(header, fileKey, 0, false, pieces[0]);
    const second = sealFileChunk(header, fileKey, 1, false, pieces[1]);
    const sealed = Buffer.concat([header.bytes, first, second, last]);
    expect((await open(sealed)).equals(plain)).toBe(true);
  });

  it('opens only in its own place and with its own last-or-not', () => {
    const sealed = sealFileChunk(header, fileKey, 4, false, randomBytes(CHUNK));
    expect(openFileChunk(header, fileKey, 4, false, sealed).ok).toBe(true);
    expect(openFileChunk(header, fileKey, 5, false, sealed).ok).toBe(false);
    expect(openFileChunk(header, fileKey, 4, true, sealed).ok).toBe(false);
  });

  it('opens only under the header it was sealed with', () => {
    const sealed = sealFileChunk(header, fileKey, 0, true, Buffer.from('a chunk'));
    const other = newSealedFileHeader(keyId, CHUNK);
    expect(openFileChunk(other, sealedFileKey(other, key), 0, true, sealed).ok).toBe(false);
    // The same salt under another chunk size is another header, and another key.
    const resized = parseSealedFileHeader(
      Buffer.concat([
        header.bytes.subarray(0, header.bytes.byteLength - 1),
        Buffer.from([CHUNK + 1]),
      ])
    )!;
    expect(openFileChunk(resized, sealedFileKey(resized, key), 0, true, sealed).ok).toBe(false);
  });

  it('keeps its place past four billion chunks', () => {
    const far = 2 ** 32 + 7;
    const sealed = sealFileChunk(header, fileKey, far, false, randomBytes(CHUNK));
    expect(openFileChunk(header, fileKey, far, false, sealed).ok).toBe(true);
    expect(openFileChunk(header, fileKey, 7, false, sealed).ok).toBe(false);
  });

  it('is refused when it is not the chunk size and not the last, or longer than a chunk', () => {
    expect(() => sealFileChunk(header, fileKey, 0, false, randomBytes(CHUNK - 1))).toThrow(
      RangeError
    );
    expect(() => sealFileChunk(header, fileKey, 0, true, randomBytes(CHUNK + 1))).toThrow(
      RangeError
    );
    expect(openFileChunk(header, fileKey, 0, true, randomBytes(TAG - 1)).ok).toBe(false);
  });
});

describe('a file sealed in parts', () => {
  it('is the same sealed file as one sealed in a single pass, whatever order the parts went in', async () => {
    const plain = randomBytes(CHUNK * 7 + 5);
    const header = newSealedFileHeader(keyId, CHUNK);
    const partBytes = CHUNK * 3;
    const parts: Buffer[] = [];
    for (const index of [2, 0, 1]) {
      const part = plain.subarray(index * partBytes, (index + 1) * partBytes);
      parts[index] = await collect(
        sealFileChunks(cut(part, 41), header, key, index * 3, index === 2)
      );
    }
    const sealed = Buffer.concat([header.bytes, ...parts]);
    expect(sealed.byteLength).toBe(sealedFileLength(header, plain.byteLength));
    expect((await collect(openFileStream(cut(sealed, 53), keyId, key))).equals(plain)).toBe(true);
  });

  it('refuses a part that stops inside a chunk when it is not the last', async () => {
    const header = newSealedFileHeader(keyId, CHUNK);
    await expect(
      collect(sealFileChunks(cut(randomBytes(CHUNK + 1), 16), header, key, 0, false))
    ).rejects.toThrow(RangeError);
  });

  it('does not open when its last part is missing', async () => {
    const header = newSealedFileHeader(keyId, CHUNK);
    const first = await collect(
      sealFileChunks(cut(randomBytes(CHUNK * 2), 16), header, key, 0, false)
    );
    await expect(
      collect(openFileStream(cut(Buffer.concat([header.bytes, first]), 50), keyId, key))
    ).rejects.toThrow(DecryptionError);
  });
});

describe('a sealed file header', () => {
  it('is refused for a key id that does not fit or a chunk size out of range', () => {
    expect(() => newSealedFileHeader('')).toThrow(RangeError);
    expect(() => newSealedFileHeader('k'.repeat(256))).toThrow(RangeError);
    expect(() => newSealedFileHeader(keyId, 0)).toThrow(RangeError);
    expect(() => newSealedFileHeader(keyId, 65 * 1_048_576)).toThrow(RangeError);
  });

  it('does not parse until it is whole, or when it names a chunk size out of range', () => {
    const header = newSealedFileHeader(keyId, CHUNK);
    expect(parseSealedFileHeader(header.bytes.subarray(0, header.bytes.byteLength - 1))).toBeNull();
    expect(sealedFileHeaderLength(SEALED_FILE_MAGIC)).toBeNull();
    const zero = Buffer.from(header.bytes);
    zero.writeUInt32BE(0, zero.byteLength - 4);
    expect(parseSealedFileHeader(zero)).toBeNull();
    const huge = Buffer.from(header.bytes);
    huge.writeUInt32BE(0xffff_ffff, huge.byteLength - 4);
    expect(parseSealedFileHeader(huge)).toBeNull();
  });
});
