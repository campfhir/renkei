/**
 * A blob store on the local disk: one file per object under a directory,
 * its content type in a sidecar beside it. For development and the
 * Playwright suite, where there is no Azure and no emulator — uploads,
 * downloads, text extraction and retention then run end to end against
 * real bytes. Not for a deployment: nothing here is replicated, and the
 * directory is whatever the environment said.
 *
 * An object written in blocks has each block as a file in `<object>.blocks/`
 * until the commit joins them into the object and removes the directory.
 *
 * Keys are the store's own (`chat/<domain>/<uuid>`, keys.ts), so they
 * become paths as they are; anything that could step outside the root is
 * refused as NOT_FOUND rather than resolved.
 */

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { LocalBlobConfig } from './config';
import type { BlobError, BlobObject, BlobObjectStream, BlobStore } from './contract';

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

function codeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  const code: unknown = error.code;
  return typeof code === 'string' ? code : null;
}

function failure(error: unknown): Result<never, BlobError> {
  const code = codeOf(error);
  if (code === 'ENOENT') return err('NOT_FOUND' as const);
  if (code === 'EACCES' || code === 'EPERM') {
    return err('AUTH' as const, { message: 'The blob directory is not writable.' });
  }
  return err('PROVIDER_ERROR' as const, {
    message: error instanceof Error ? error.message : String(error),
  });
}

export function createLocalBlobStore(config: LocalBlobConfig): BlobStore {
  const root = path.resolve(config.dir);
  const pathOf = (key: string): string | null => {
    if (!SAFE_KEY.test(key)) return null;
    const target = path.resolve(root, key);
    return target.startsWith(root + path.sep) ? target : null;
  };
  const metaOf = (file: string): string => `${file}.meta.json`;
  const blocksOf = (file: string): string => `${file}.blocks`;
  const blockOf = (file: string, index: number): string =>
    path.join(blocksOf(file), String(index).padStart(8, '0'));

  const store: BlobStore = {
    provider: 'local',

    async ensureContainer() {
      try {
        await mkdir(root, { recursive: true });
        return ok(undefined);
      } catch (error) {
        return failure(error);
      }
    },

    async putObject(key, bytes, contentType) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, bytes);
        await writeFile(metaOf(file), JSON.stringify({ contentType }));
        return ok(undefined);
      } catch (error) {
        return failure(error);
      }
    },

    async putObjectStream(key, body, contentType) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      // Written beside it and moved into place, so a stream that fails
      // half way leaves the key as it was.
      const partial = `${file}.${randomUUID()}.partial`;
      try {
        await mkdir(path.dirname(file), { recursive: true });
        let sizeBytes = 0;
        const counted = async function* (): AsyncGenerator<Uint8Array> {
          for await (const chunk of body) {
            sizeBytes += chunk.byteLength;
            yield chunk;
          }
        };
        await pipeline(Readable.from(counted()), createWriteStream(partial));
        await rename(partial, file);
        await writeFile(metaOf(file), JSON.stringify({ contentType }));
        return ok({ sizeBytes });
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined);
        return failure(error);
      }
    },

    async putBlock(key, index, body, length) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      const partial = `${blockOf(file, index)}.${randomUUID()}.partial`;
      try {
        await mkdir(blocksOf(file), { recursive: true });
        let received = 0;
        const counted = async function* (): AsyncGenerator<Uint8Array> {
          for await (const chunk of body) {
            received += chunk.byteLength;
            if (received > length) throw new Error(`the block ran past its ${length} bytes`);
            yield chunk;
          }
        };
        await pipeline(Readable.from(counted()), createWriteStream(partial));
        if (received !== length) {
          throw new Error(`the block ended at ${received} of its ${length} bytes`);
        }
        await rename(partial, blockOf(file, index));
        return ok(undefined);
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined);
        return failure(error);
      }
    },

    async commitBlocks(key, count, contentType) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      const partial = `${file}.${randomUUID()}.partial`;
      try {
        // Every block is looked for before anything is written.
        for (let index = 0; index < count; index += 1) {
          try {
            await stat(blockOf(file, index));
          } catch {
            return err('PROVIDER_ERROR' as const, { message: `Block ${index} was never put.` });
          }
        }
        await mkdir(path.dirname(file), { recursive: true });
        const joined = async function* (): AsyncGenerator<Uint8Array> {
          for (let index = 0; index < count; index += 1) {
            yield* createReadStream(blockOf(file, index));
          }
        };
        await pipeline(Readable.from(joined()), createWriteStream(partial));
        await rename(partial, file);
        await writeFile(metaOf(file), JSON.stringify({ contentType }));
        await rm(blocksOf(file), { recursive: true, force: true });
        return ok(undefined);
      } catch (error) {
        await rm(partial, { force: true }).catch(() => undefined);
        return failure(error);
      }
    },

    async discardBlocks(key) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        await rm(blocksOf(file), { recursive: true, force: true });
        return ok(undefined);
      } catch (error) {
        return failure(error);
      }
    },

    async getObject(key) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        const [bytes, contentType] = await Promise.all([
          readFile(file),
          readContentType(metaOf(file)),
        ]);
        const object: BlobObject = { bytes: new Uint8Array(bytes), contentType };
        return ok(object);
      } catch (error) {
        return failure(error);
      }
    },

    async getObjectStream(key) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        const [size, contentType] = await Promise.all([stat(file), readContentType(metaOf(file))]);
        const stream: BlobObjectStream = {
          body: webStreamOf(file),
          contentType,
          contentLength: size.size,
        };
        return ok(stream);
      } catch (error) {
        return failure(error);
      }
    },

    async getObjectRange(key, offset, length) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        const [size, contentType] = await Promise.all([stat(file), readContentType(metaOf(file))]);
        if (offset >= size.size) return err('OUT_OF_RANGE' as const);
        const contentLength = Math.min(length, size.size - offset);
        const stream: BlobObjectStream = {
          body: webStreamOf(file, { start: offset, end: offset + contentLength - 1 }),
          contentType,
          contentLength,
        };
        return ok(stream);
      } catch (error) {
        return failure(error);
      }
    },

    async deleteObject(key) {
      const file = pathOf(key);
      if (!file) return err('NOT_FOUND' as const);
      try {
        await stat(file);
      } catch (error) {
        return failure(error);
      }
      try {
        await rm(file, { force: true });
        await rm(metaOf(file), { force: true });
        return ok(undefined);
      } catch (error) {
        return failure(error);
      }
    },
  };
  return store;
}

/**
 * The file, or the bytes of it from `start` to `end` inclusive, as a web
 * stream, read as it is asked for: a slow reader holds the file back
 * rather than have it queue in memory. Node's `Readable.toWeb` returns
 * its own `ReadableStream<any>`, which the web app's DOM typing of the
 * contract does not accept; a stream built on the contract's own type
 * does.
 */
function webStreamOf(
  file: string,
  range?: { start: number; end: number }
): ReadableStream<Uint8Array> {
  const source = createReadStream(file, range);
  const chunks: AsyncIterator<Buffer | string> = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) return controller.close();
      const chunk = next.value;
      controller.enqueue(
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      );
    },
    cancel() {
      source.destroy();
    },
  });
}

async function readContentType(metaFile: string): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(metaFile, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || !('contentType' in parsed)) return null;
    const contentType: unknown = parsed.contentType;
    return typeof contentType === 'string' ? contentType : null;
  } catch {
    return null;
  }
}
