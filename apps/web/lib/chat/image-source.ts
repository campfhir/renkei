/**
 * why: when the person's message builds on a picture ("make it bluer", "same
 * bear, but in winter"), the chat model, which can see the conversation, says
 * so with `sourceImage`: a file's name in this chat, or "last".
 *
 * security: the file is rebuilt through the same validators as anything else
 * that comes from outside before it goes to the image model, so a user's upload
 * loses its metadata too. Only this chat's files are searched: nothing from
 * another chat or a space is reachable by name.
 *
 * vendor: only PNG and JPEG, which every image model's edit takes.
 */

import { sanitizeBytes } from '@renkei/document-render';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { fileCipherFor } from './artifact-access';
import { listAttachments, readAttachmentBytes, type AttachmentRow } from './attachments';
import type { ContentCipher } from './content-crypto';

export interface ImageFile {
  filename: string;
  contentType: string;
  /** invariant: 'model' for a picture a tool drew; anything else is the person's own upload. */
  origin: string;
}

const EDITABLE = new Set(['image/png', 'image/jpeg']);

const NAMES_LISTED = 10;
const LAST = new Set(['', 'last', 'previous', 'latest']);

export type SourcePick<T extends ImageFile> = { ok: true; file: T } | { ok: false; reason: string };

/**
 * invariant: `files` is oldest first, as listAttachments returns them. "last"
 * (or nothing) is the newest picture a tool drew, else the newest image of any
 * kind. A name is matched exactly (ignoring case), then as a part of a name,
 * newest first.
 */
export function pickSourceImage<T extends ImageFile>(
  files: readonly T[],
  wanted: string
): SourcePick<T> {
  const images = files.filter((file) => EDITABLE.has(file.contentType)).reverse();
  if (images.length === 0) {
    return {
      ok: false,
      reason:
        'There is no earlier PNG or JPEG image in this chat to build on. Leave sourceImage out to draw a new one.',
    };
  }
  const name = wanted.trim().toLowerCase();
  if (LAST.has(name)) {
    return { ok: true, file: images.find((file) => file.origin === 'model') ?? images[0]! };
  }
  const exact = images.find((file) => file.filename.toLowerCase() === name);
  if (exact) return { ok: true, file: exact };
  const partial = images.find((file) => file.filename.toLowerCase().includes(name));
  if (partial) return { ok: true, file: partial };
  const names = images
    .slice(0, NAMES_LISTED)
    .map((file) => file.filename)
    .join(', ');
  return {
    ok: false,
    reason: `No image called "${wanted}" in this chat. Its images, newest first: ${names}. Use one of those names, or "last".`,
  };
}

export interface SourceImage {
  bytes: Buffer;
  mediaType: 'image/png' | 'image/jpeg';
  filename: string;
}

export type SourceLoad = { ok: true; image: SourceImage } | { ok: false; reason: string };

export interface SourceScope {
  subject: string;
  chatId: string;

  cipher: ContentCipher;
  spaceId?: string | null;
}

export async function loadSourceImage(scope: SourceScope, wanted: string): Promise<SourceLoad> {
  let rows: AttachmentRow[];
  try {
    rows = await listAttachments({ chatId: scope.chatId });
  } catch (error) {
    logger.error(
      '{actor}\'s chat could not list its files to find the picture "{wanted}"; the model was told the files could not be read: {error}',
      {
        component: 'chat/image-source',
        ...(await whoIs(scope.subject)),
        chatId: scope.chatId,
        wanted,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return { ok: false, reason: 'This chat’s files could not be read just now.' };
  }
  const picked = pickSourceImage(rows, wanted);
  if (!picked.ok) return picked;
  const cipher = await fileCipherFor(scope, picked.file);
  if (!cipher) return { ok: false, reason: `No key opens ${picked.file.filename} for you.` };
  const object = await readAttachmentBytes(picked.file, cipher);
  if (!object.ok) {
    return {
      ok: false,
      reason:
        object.err.type === 'UNCONFIGURED'
          ? 'The file store is not available.'
          : `${picked.file.filename} could not be read back from storage.`,
    };
  }
  const extension = picked.file.contentType === 'image/jpeg' ? 'jpg' : 'png';
  // security: rebuilt, not trusted: an upload may carry metadata or worse.
  const checked = sanitizeBytes(extension, Buffer.from(object.val));
  if (!checked.ok) {
    return {
      ok: false,
      reason: `${picked.file.filename} is not a valid ${extension.toUpperCase()} image, so it cannot be built on: ${checked.reason}`,
    };
  }
  return {
    ok: true,
    image: {
      bytes: checked.bytes,
      mediaType: picked.file.contentType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      filename: picked.file.filename,
    },
  };
}
