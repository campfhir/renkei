/**
 * Artifacts — a chat's attachments and a space's files, one kind of
 * row (migration 163): bytes in the org's object store, a metadata row
 * here, and the text extracted at upload so the model can read a file on
 * any provider. Bytes and text alike are sealed under the row's key
 * (content-crypto.ts): the store holds a `renc2b` buffer it cannot read,
 * and `readAttachmentBytes` is the one way back to the file. A row
 * belongs to the person who uploaded it (or whose chat produced it); a
 * chat holds it by `chat_id`, a space through an
 * `artifact_references` row that also says how the space's chats use
 * it. Every operation is scoped by the owner (uploads) or by the access
 * the caller already resolved (reads — artifact-access.ts).
 */

import { getDataStore, type ArtifactRecord, type SpaceArtifactRecord } from '@renkei/db';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { LlmContentBlock } from '@renkei/agent-llm';
import { chatAttachmentKey, resolveTenantBlobStore, type BlobStore } from '@renkei/blob-store';
import {
  isResourceSealedBytes,
  isSealedFile,
  parseSealedFileHeader,
  sealedFileSpan,
  SEALED_FILE_HEADER_MAX_BYTES,
} from '@renkei/crypto';
import { extractText, isExtractableCandidate } from '@renkei/document-text';
import {
  callMistralOcr,
  describeMistralOcrError,
  resolveMistralOcrConfig,
} from '@renkei/connector-mistral-ocr';
import { getOrgSettings, getKeyDomain } from '@renkei/settings';
import { randomUUID } from 'node:crypto';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { recordDocumentUsage } from '@/lib/usage/document-usage';
import { openBytes, openText, sealText, type ContentCipher } from './content-crypto';
import type { OutboundRedactor } from './outbound-redaction';
import type { AttachmentView } from './views';

/** What a prompt inlines per attachment; the rest is read on demand. */
export const INLINE_EXCERPT_CHARS = 40_000;
/**
 * A file over this is never put in a prompt, as text or as a document or
 * image block: the model reads it on demand with chat_read_attachment.
 */
export const PROMPT_FILE_MAX_BYTES = 5 * 1_048_576;
/** What is kept of the extracted text at all. */
export const EXTRACTED_TEXT_MAX_CHARS = 200_000;

/** Extract status of a file whose text needs OCR: a scan, or an image. */
export const NEEDS_OCR = 'needs_ocr';
const OCR_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/tiff']);

/**
 * Pictures a vision model can look at: the formats the model APIs take
 * (TIFF is read by OCR only). A picture like this is described even when
 * it has no text.
 */
const DESCRIBABLE_PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export function isDescribablePicture(contentType: string): boolean {
  return DESCRIBABLE_PICTURE_TYPES.has(contentType);
}

/** Whether the OCR connector takes this file: a PDF or one of the image types above. */
export function isOcrCandidate(filename: string, contentType: string): boolean {
  return (
    contentType === 'application/pdf' ||
    /\.pdf$/i.test(filename) ||
    OCR_IMAGE_TYPES.has(contentType)
  );
}
/** How many files one OCR pass works on at once. */
const OCR_CONCURRENCY = 3;

const TEXT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/x-yaml',
  'application/yaml',
  'text/csv',
  'text/markdown',
  'text/plain',
  'text/html',
  'text/xml',
]);

export type AttachmentError = 'UNCONFIGURED' | 'TOO_LARGE' | 'STORE' | 'CONTENT_KEY' | 'DB_ERROR';

/**
 * Why a file's bytes could not be read back. `TOO_LARGE` is a file over
 * what is ever held whole: it is read as a stream or not at all.
 */
export type ReadBytesError = 'UNCONFIGURED' | 'NOT_FOUND' | 'STORE' | 'CONTENT_KEY' | 'TOO_LARGE';

/**
 * The largest file `readAttachmentBytes` will hold whole: the top of the
 * range an organization may set its direct attachment limit to
 * (docs/streaming-uploads-design.md). A reader with a lower limit of its
 * own checks that itself.
 */
export const DIRECT_READ_MAX_BYTES = 104_857_600;

/** What the store is told a sealed object is: nothing it could serve or sniff. */
const SEALED_CONTENT_TYPE = 'application/octet-stream';

/**
 * Which key seals a row's extracted text: its own (`artifact`), or —
 * a plain chat upload, or a row from before artifacts had keys of their
 * own — the key of the chat or space it lives in (`key_ref`).
 */
export type ArtifactKeyKind = 'artifact' | 'chat' | 'space';

export interface AttachmentRow {
  id: string;
  ownerSubject: string;
  /** The chat it was uploaded to or produced in; null once that chat is gone, or for a library upload. */
  chatId: string | null;
  messageId: string | null;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  extractStatus: string;
  /** `upload` (a person's file) or `model` (a file a tool handed back). */
  origin: string;
  keyKind: ArtifactKeyKind;
  keyRef: string | null;
  /**
   * The digest the organization's model wrote for the search index
   * (artifact-digest.ts): in the clear, unlike the text. `digestStatus`
   * says whether it is there yet.
   */
  summary: string | null;
  keywords: string[];
  digestStatus: string;
  createdAt: Date;
  updatedAt: Date;
}

/** How a space's chats use one artifact (artifact_references.mode). */
export type ReferenceMode = 'always' | 'on_demand';

export function isReferenceMode(value: unknown): value is ReferenceMode {
  return value === 'always' || value === 'on_demand';
}

/** An artifact as one space holds it. */
export interface SpaceArtifactRow extends AttachmentRow {
  referenceId: string;
  mode: ReferenceMode;
  addedBy: string;
}

/** A store record as the chat's modules hold an attachment. */
function recordOf(record: ArtifactRecord): AttachmentRow {
  return {
    id: record.id,
    ownerSubject: record.ownerSubject,
    chatId: record.chatId,
    messageId: record.messageId,
    blobKey: record.blobKey,
    filename: record.filename,
    contentType: record.contentType,
    sizeBytes: record.sizeBytes,
    extractStatus: record.extractStatus,
    origin: record.origin,
    keyKind: record.keyKind === 'chat' || record.keyKind === 'space' ? record.keyKind : 'artifact',
    keyRef: record.keyRef,
    summary: record.summary,
    keywords: record.keywords,
    digestStatus: record.digestStatus,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function spaceRecordOf(record: SpaceArtifactRecord): SpaceArtifactRow {
  return {
    ...recordOf(record),
    referenceId: record.referenceId,
    mode: record.mode === 'always' ? 'always' : 'on_demand',
    addedBy: record.addedBy,
  };
}

export function toAttachmentView(row: AttachmentRow): AttachmentView {
  return {
    id: row.id,
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    extractStatus: row.extractStatus,
    messageId: row.messageId,
  };
}

/** Filenames are display labels: trimmed, path-free, bounded. */
export function cleanFilename(value: string): string {
  const base = value.split(/[\\/]/).pop() ?? '';
  const cleaned = Array.from(base)
    .filter((char) => char.charCodeAt(0) >= 32)
    .join('')
    .trim();
  return (cleaned || 'file').slice(0, 255);
}

export function cleanContentType(value: string | null): string {
  const type = (value ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)
    ? type.slice(0, 127)
    : 'application/octet-stream';
}

async function extract(
  bytes: Uint8Array,
  filename: string,
  contentType: string,
  ownerSubject: string
): Promise<{ text: string | null; status: string }> {
  if (TEXT_TYPES.has(contentType) || contentType.startsWith('text/')) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return { text: text.slice(0, EXTRACTED_TEXT_MAX_CHARS), status: 'done' };
  }
  if (OCR_IMAGE_TYPES.has(contentType)) return { text: null, status: NEEDS_OCR };
  if (!isExtractableCandidate({ fileName: filename, contentType })) {
    return { text: null, status: 'unsupported' };
  }
  const result = await extractText(bytes, {
    fileName: filename,
    contentType,
    maxChars: EXTRACTED_TEXT_MAX_CHARS,
  });
  if (!result.ok) {
    if (result.err.type !== 'UNSUPPORTED_FORMAT' && result.err.type !== 'INPUT_TOO_LARGE') {
      logger.warn(
        'the text of "{filename}" uploaded by {actor} could not be extracted ({reason}); the file is stored without searchable text',
        {
          component: 'chat/attachments',
          ...(await whoIs(ownerSubject)),
          filename,
          contentType,
          sizeBytes: bytes.byteLength,
          reason: result.err.type,
          ...('message' in result.err && result.err.message ? { detail: result.err.message } : {}),
        }
      );
    }
    return {
      text: null,
      status:
        result.err.type === 'UNSUPPORTED_FORMAT'
          ? 'unsupported'
          : result.err.type === 'INPUT_TOO_LARGE'
            ? 'too_large'
            : 'failed',
    };
  }
  if (result.val.notes.includes('scanned-pdf')) return { text: null, status: NEEDS_OCR };
  return { text: result.val.text.slice(0, EXTRACTED_TEXT_MAX_CHARS), status: 'done' };
}

/**
 * OCRs one file that came up as needs_ocr and stores the text. A file
 * OCR cannot read is marked ocr_failed, so a mass upload never retries
 * the same file forever; with no OCR connector the file stays needs_ocr.
 */
/**
 * OCRs one file and stores the text. Its start and, on success, its
 * duration and page count are recorded (artifacts' ocr_* columns), which is
 * what the library's progress and ETA are worked out from. A file that
 * failed is marked ocr_failed and a run that did not finish clears its
 * start, so nothing looks in flight after it has stopped.
 */
export async function ocrOne(
  row: AttachmentRow,
  redactor: OutboundRedactor | null,
  cipher: ContentCipher
): Promise<string> {
  const store = getDataStore();
  const startedAt = Date.now();
  await store.artifacts.update(row.id, { ocrStartedAt: new Date(startedAt) });
  let status: string;
  try {
    status = await ocrAttempt(row, redactor, cipher, startedAt);
  } catch (error) {
    logger.error(
      'the OCR read of "{filename}" of {actor} crashed; the file is no longer marked in progress: {error}',
      {
        component: 'chat/ocr',
        ...(await whoIs(row.ownerSubject)),
        artifactId: row.id,
        filename: row.filename,
        contentType: row.contentType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    await store.artifacts.update(row.id, { ocrStartedAt: null });
    throw error;
  }
  if (status !== 'done') {
    // A re-read that finds nothing leaves the text it already had in place.
    const keepsText = status === 'none' && row.extractStatus === 'done';
    await store.artifacts.update(
      row.id,
      (status === 'ocr_failed' || status === 'none') && !keepsText
        ? { ocrStartedAt: null, extractStatus: status }
        : { ocrStartedAt: null }
    );
  }
  return status;
}

/**
 * Records why an OCR read did not finish, with the file it was for. The
 * library shows only the status, so this is where the reason is kept.
 */
async function logOcrFailure(
  row: AttachmentRow,
  outcome: 'failed' | 'deferred',
  reason: string
): Promise<void> {
  logger.warn('"{filename}" of {actor} was not read by OCR ({reason}); {consequence}', {
    component: 'chat/ocr',
    outcome,
    consequence:
      outcome === 'failed'
        ? 'the file is marked ocr_failed and will not be tried again'
        : 'it stays needs_ocr and will be tried again',
    // The owner puts the line in their own Activity view.
    ...(await whoIs(row.ownerSubject)),
    artifactId: row.id,
    filename: row.filename,
    contentType: row.contentType,
    sizeBytes: Number(row.sizeBytes),
    reason,
  });
}

async function ocrAttempt(
  row: AttachmentRow,
  redactor: OutboundRedactor | null,
  cipher: ContentCipher,
  startedAt: number
): Promise<string> {
  const config = await resolveMistralOcrConfig();
  if (!config.ok) return NEEDS_OCR;
  const bytes = await readAttachmentBytes(row, cipher);
  if (!bytes.ok) {
    // No store, or no key right now, is worth another try; a missing or
    // unreadable object is the file.
    const reason = `could not read the file from storage (${bytes.err.type}${
      bytes.err.message ? `: ${bytes.err.message}` : ''
    })`;
    if (bytes.err.type === 'UNCONFIGURED' || bytes.err.type === 'CONTENT_KEY') {
      await logOcrFailure(row, 'deferred', reason);
      return NEEDS_OCR;
    }
    await logOcrFailure(row, 'failed', reason);
    return 'ocr_failed';
  }
  const ocr = await callMistralOcr(
    config.val,
    { bytes: bytes.val, filename: row.filename, contentType: row.contentType },
    // Debug traces only: a failed read is logged once, by logOcrFailure, with its owner.
    { logger: { debug: (message, attrs) => logger.debug(message, attrs) } }
  );
  const markdown = ocr.ok
    ? ocr.val.pages
        .map((page) => page.markdown)
        .join('\n\n')
        .slice(0, EXTRACTED_TEXT_MAX_CHARS)
    : '';
  if (!ocr.ok) {
    // An unreachable service is worth another try; anything else is the file.
    const reason = describeMistralOcrError(ocr.err);
    if (ocr.err.type !== 'unreachable') {
      logOcrFailure(row, 'failed', reason);
      return 'ocr_failed';
    }
    logOcrFailure(row, 'deferred', reason);
    return NEEDS_OCR;
  }
  // The pages were read and billed whether or not any text came back.
  await recordDocumentUsage({
    subject: row.ownerSubject,
    artifactId: row.id,
    kind: 'ocr',
    pages: ocr.val.pagesProcessed,
  });
  // A photo has no text to read: that is what the file holds, not a failure.
  if (!markdown.trim()) return 'none';
  const sealed = sealText(redactor ? redactor.apply(markdown).text : markdown, cipher);
  if (!sealed.ok) {
    logOcrFailure(row, 'deferred', `could not seal the OCR text (${sealed.err.type})`);
    return NEEDS_OCR;
  }
  const finishedAt = Date.now();
  await getDataStore().artifacts.update(row.id, {
    extractedText: sealed.val,
    extractStatus: 'done',
    digestStatus: 'pending',
    ocrStartedAt: null,
    ocrFinishedAt: new Date(finishedAt),
    ocrMillis: finishedAt - startedAt,
    ocrPages: ocr.val.pagesProcessed,
    updatedAt: new Date(finishedAt),
  });
  return 'done';
}

/**
 * OCRs the caller's unsent files in a chat that still need it, a few at
 * a time, and returns each one's resulting status. The composer calls
 * this after a mass upload and repeats it for whatever is still
 * needs_ocr, so it is safe to call twice and to interrupt.
 */
export async function ocrChatAttachments(input: {
  ownerSubject: string;
  chatId: string;
  attachmentIds: string[];
  redactor: OutboundRedactor | null;
  /** The chat's cipher: the text lands under the chat's key. */
  cipher: ContentCipher;
}): Promise<Array<{ id: string; extractStatus: string }>> {
  const ids = input.attachmentIds.filter(isUuid);
  if (ids.length === 0 || !isUuid(input.chatId)) return [];
  const rows = (
    await getDataStore().artifacts.listNeedingOcr({
      ownerSubject: input.ownerSubject,
      chatId: input.chatId,
      artifactIds: ids,
    })
  ).map(recordOf);
  const results: Array<{ id: string; extractStatus: string }> = [];
  let next = 0;
  const lane = async () => {
    while (next < rows.length) {
      const row = rows[next++];
      results.push({
        id: row.id,
        extractStatus: await ocrOne(row, input.redactor, input.cipher),
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(OCR_CONCURRENCY, rows.length) }, lane));
  return results;
}

export async function createAttachment(input: {
  /** Chosen ahead when the row's own key is minted first (artifact-library.ts). */
  id?: string;
  ownerSubject: string;
  chatId: string | null;
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  maxBytes: number;
  redactor: OutboundRedactor | null;
  /** The cipher the bytes and the text are sealed under — the key `key` names. */
  cipher: ContentCipher;
  /** Which key `cipher` is: the chat's (a plain chat upload) or the artifact's own. */
  key: { kind: 'chat'; ref: string } | { kind: 'artifact' };
  /** A file a tool produced hangs off the tool-results row it came with. */
  origin?: 'upload' | 'model';
  messageId?: string | null;
}): Promise<Result<AttachmentRow, AttachmentError>> {
  if (input.bytes.byteLength > input.maxBytes) return err('TOO_LARGE' as const);
  const store = await resolveTenantBlobStore();
  if (!store.ok) return err('UNCONFIGURED' as const);
  const id = input.id ?? randomUUID();
  const key = chatAttachmentKey(await getKeyDomain(), id);
  if (!key.ok) return err('STORE' as const);

  const filename = cleanFilename(input.filename);
  const contentType = cleanContentType(input.contentType);
  const extracted = await extract(input.bytes, filename, contentType, input.ownerSubject);
  let sealedText: string | null = null;
  if (extracted.text !== null) {
    const text = input.redactor ? input.redactor.apply(extracted.text).text : extracted.text;
    const sealed = sealText(text, input.cipher);
    if (!sealed.ok) return err('CONTENT_KEY' as const);
    sealedText = sealed.val;
  }

  const put = await storeSealed(store.val, key.val, input.bytes, input.cipher);
  if (!put.ok) return err(put.err.type, { message: put.err.message });
  try {
    const inserted = await getDataStore().artifacts.create({
      id,
      ownerSubject: input.ownerSubject,
      chatId: input.chatId,
      messageId: input.messageId ?? null,
      origin: input.origin ?? 'upload',
      keyKind: input.key.kind,
      keyRef: input.key.kind === 'chat' ? input.key.ref : null,
      blobKey: key.val,
      filename,
      contentType,
      sizeBytes: input.bytes.byteLength,
      extractedText: sealedText,
      extractStatus: extracted.status,
      // Text to digest for the search index, once the row is there.
      digestStatus: sealedText !== null || isDescribablePicture(contentType) ? 'pending' : 'none',
    });
    return ok(recordOf(inserted));
  } catch (error) {
    // Never leave bytes without a row: the sweep would not know about them.
    await store.val.deleteObject(key.val);
    return err('DB_ERROR' as const, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Bytes in hand written to the store sealed, as `renc3b`: the same
 * envelope a file uploaded in parts ends up in, so every file written
 * from here on reads the same way, whole or by range.
 */
export async function storeSealed(
  store: BlobStore,
  blobKey: string,
  bytes: Uint8Array,
  cipher: ContentCipher
): Promise<Result<void, 'CONTENT_KEY' | 'STORE'>> {
  const sealing = cipher.sealStream(once(bytes));
  if (!sealing.ok) return err('CONTENT_KEY' as const, { message: sealing.err.message });
  const put = await store.putObjectStream(blobKey, sealing.val, SEALED_CONTENT_TYPE);
  return put.ok ? ok(undefined) : err('STORE' as const, { message: put.err.message });
}

/**
 * The row for a file that is already in the store, sealed under `cipher`:
 * an upload in parts, completed (lib/uploads). A file within
 * `directLimit` is read back once for its text, as `createAttachment`
 * extracts it; a larger one is stored without text (`too_large`) and is
 * never read whole by anything.
 */
export async function createAttachmentFromStored(input: {
  id: string;
  ownerSubject: string;
  chatId: string | null;
  blobKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  directLimit: number;
  redactor: OutboundRedactor | null;
  cipher: ContentCipher;
  key: { kind: 'chat'; ref: string } | { kind: 'artifact' };
}): Promise<Result<AttachmentRow, AttachmentError>> {
  const filename = cleanFilename(input.filename);
  const contentType = cleanContentType(input.contentType);
  let extracted: { text: string | null; status: string } = { text: null, status: 'too_large' };
  if (input.sizeBytes <= Math.min(input.directLimit, DIRECT_READ_MAX_BYTES)) {
    const bytes = await readAttachmentBytes(
      { blobKey: input.blobKey, sizeBytes: input.sizeBytes },
      input.cipher
    );
    if (!bytes.ok) {
      return err(bytes.err.type === 'CONTENT_KEY' ? ('CONTENT_KEY' as const) : ('STORE' as const), {
        message: bytes.err.message,
      });
    }
    // What the store holds is what was sealed part by part; a length that
    // differs from what the upload declared is not the file the person sent.
    if (bytes.val.byteLength !== input.sizeBytes) {
      return err('STORE' as const, { message: 'the stored file is not the size the upload said' });
    }
    extracted = await extract(bytes.val, filename, contentType, input.ownerSubject);
  }
  let sealedText: string | null = null;
  if (extracted.text !== null) {
    const text = input.redactor ? input.redactor.apply(extracted.text).text : extracted.text;
    const sealed = sealText(text, input.cipher);
    if (!sealed.ok) return err('CONTENT_KEY' as const);
    sealedText = sealed.val;
  }
  try {
    const inserted = await getDataStore().artifacts.create({
      id: input.id,
      ownerSubject: input.ownerSubject,
      chatId: input.chatId,
      messageId: null,
      origin: 'upload',
      keyKind: input.key.kind,
      keyRef: input.key.kind === 'chat' ? input.key.ref : null,
      blobKey: input.blobKey,
      filename,
      contentType,
      sizeBytes: input.sizeBytes,
      extractedText: sealedText,
      extractStatus: extracted.status,
      digestStatus: sealedText !== null || isDescribablePicture(contentType) ? 'pending' : 'none',
    });
    return ok(recordOf(inserted));
  } catch (error) {
    return err('DB_ERROR' as const, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * The file's bytes, opened under the key the caller resolved for the row
 * (artifact-access.ts). A file stored before bytes were sealed comes back
 * as it is and is sealed in place on the way, under that same key, so the
 * store holds it sealed from then on; a reader whose cipher cannot seal
 * (no key, as the marker says) still reads it, and leaves it for the next.
 *
 * The whole file comes back in memory, so a file over
 * `DIRECT_READ_MAX_BYTES` is refused before any of it is fetched; pass
 * the row's `sizeBytes` so that it can be. `openAttachmentStream` reads a
 * file of any size.
 */
export async function readAttachmentBytes(
  file: { blobKey: string; sizeBytes?: number; filename?: string; ownerSubject?: string },
  cipher: ContentCipher
): Promise<Result<Uint8Array, ReadBytesError>> {
  if (file.sizeBytes !== undefined && file.sizeBytes > DIRECT_READ_MAX_BYTES) {
    return err('TOO_LARGE' as const);
  }
  const store = await resolveTenantBlobStore();
  if (!store.ok) return err('UNCONFIGURED' as const);
  const object = await store.val.getObject(file.blobKey);
  if (!object.ok) {
    return object.err.type === 'NOT_FOUND'
      ? err('NOT_FOUND' as const)
      : err('STORE' as const, { message: object.err.message });
  }
  if (isSealedFile(object.val.bytes)) {
    const opening = cipher.openStream(once(object.val.bytes));
    if (!opening.ok) return err('CONTENT_KEY' as const, { message: opening.err.message });
    try {
      const parts: Uint8Array[] = [];
      for await (const part of opening.val) parts.push(part);
      return ok(Buffer.concat(parts));
    } catch (error) {
      return err('CONTENT_KEY' as const, { message: messageOf(error) });
    }
  }
  if (isResourceSealedBytes(object.val.bytes)) {
    const opened = openBytes(object.val.bytes, cipher);
    return opened.ok
      ? ok(opened.val)
      : err('CONTENT_KEY' as const, { message: opened.err.message });
  }
  await sealInPlace(store.val, file, object.val.bytes, cipher);
  return ok(object.val.bytes);
}

/** A file's content on its way out, and how many bytes it will come to. */
export interface AttachmentStream {
  body: AsyncIterable<Uint8Array>;
  length: number;
}

/**
 * A file's content as a stream, all of it or bytes `range.start` to
 * `range.end` (both included, inside the file), opened under the key the
 * caller resolved for the row. A file sealed in chunks is never held:
 * only the chunks the range touches are fetched, and each is handed on
 * as it is opened. A file from before that (sealed in one pass, or in
 * the clear) is small, and is read whole as `readAttachmentBytes` reads
 * it.
 *
 * What can be known before the first byte is an error here. A chunk that
 * will not open after that (a changed or shortened file) throws from the
 * stream, and the caller's response ends there, short of its length.
 */
export async function openAttachmentStream(
  file: { blobKey: string; sizeBytes: number; filename?: string; ownerSubject?: string },
  cipher: ContentCipher,
  range?: { start: number; end: number }
): Promise<Result<AttachmentStream, ReadBytesError>> {
  const store = await resolveTenantBlobStore();
  if (!store.ok) return err('UNCONFIGURED' as const);
  // The front of the object says how it is sealed.
  const front = await store.val.getObjectRange(file.blobKey, 0, SEALED_FILE_HEADER_MAX_BYTES);
  if (!front.ok && front.err.type !== 'OUT_OF_RANGE') {
    return front.err.type === 'NOT_FOUND'
      ? err('NOT_FOUND' as const)
      : err('STORE' as const, { message: front.err.message });
  }
  let start: Buffer;
  try {
    // Nothing stored at all is an empty file from before files were sealed.
    start = front.ok ? await collected(chunksOf(front.val.body)) : Buffer.alloc(0);
  } catch (error) {
    return err('STORE' as const, { message: messageOf(error) });
  }

  if (!isSealedFile(start)) {
    const whole = await readAttachmentBytes(file, cipher);
    if (!whole.ok) return whole;
    const bytes = range ? whole.val.subarray(range.start, range.end + 1) : whole.val;
    return ok({ body: once(bytes), length: bytes.byteLength });
  }

  const header = parseSealedFileHeader(start);
  if (!header) return err('CONTENT_KEY' as const, { message: 'The file could not be opened.' });
  if (file.sizeBytes === 0) {
    // An empty file is still opened, so a wrong key is said rather than hidden.
    const sealed = await store.val.getObjectStream(file.blobKey);
    if (!sealed.ok) return err('STORE' as const, { message: sealed.err.message });
    const opening = cipher.openStream(chunksOf(sealed.val.body));
    if (!opening.ok) return err('CONTENT_KEY' as const, { message: opening.err.message });
    return ok({ body: opening.val, length: 0 });
  }
  const from = range?.start ?? 0;
  const to = range?.end ?? file.sizeBytes - 1;
  const span = sealedFileSpan(header, file.sizeBytes, from, to);
  const sealed = await store.val.getObjectRange(file.blobKey, span.offset, span.length);
  if (!sealed.ok) return err('STORE' as const, { message: sealed.err.message });
  const opening = cipher.openChunks(
    header,
    chunksOf(sealed.val.body),
    span.firstChunk,
    span.chunkCount
  );
  if (!opening.ok) {
    await sealed.val.body.cancel().catch(() => undefined);
    return err('CONTENT_KEY' as const, { message: opening.err.message });
  }
  const length = to - from + 1;
  return ok({ body: trimmed(opening.val, span.skip, length), length });
}

/** A web stream read a chunk at a time; a reader that stops early lets go of it. */
async function* chunksOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Bytes already in hand, as the stream a reader of streams expects. */
async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

async function collected(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

/** `length` bytes of `source` after its first `skip`; a source that ends sooner is an error, not a short answer. */
async function* trimmed(
  source: AsyncIterable<Uint8Array>,
  skip: number,
  length: number
): AsyncGenerator<Uint8Array> {
  let toSkip = skip;
  let left = length;
  for await (const chunk of source) {
    const part = chunk.subarray(Math.min(toSkip, chunk.byteLength), toSkip + left);
    toSkip = Math.max(0, toSkip - chunk.byteLength);
    if (part.byteLength === 0) continue;
    left -= part.byteLength;
    yield part;
    if (left === 0) return;
  }
  if (left > 0) throw new Error(`the file ended ${left} bytes short of what was asked for`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Seals a file the store still holds in the clear; best effort, the read already has the bytes. */
async function sealInPlace(
  store: BlobStore,
  file: { blobKey: string; filename?: string; ownerSubject?: string },
  bytes: Uint8Array,
  cipher: ContentCipher
): Promise<void> {
  if (cipher.unavailable || cipher.keyId === null) return;
  const put = await storeSealed(store, file.blobKey, bytes, cipher);
  if (!put.ok) {
    const owner = file.ownerSubject ? await whoIs(file.ownerSubject) : null;
    logger.warn(
      'the file {file} was read in the clear but could not be sealed in place; it stays unsealed in storage until the next read: {message}',
      {
        component: 'chat/attachments',
        ...(owner ?? {}),
        file: `${file.filename ? `"${file.filename}"` : 'at ' + file.blobKey}${owner ? ` of ${owner.actor}` : ''}`,
        ...(file.filename ? { filename: file.filename } : {}),
        key: file.blobKey,
        message: put.err.message ?? put.err.type,
      }
    );
  }
}

/** The files tools produced in this chat — what the Artifacts button lists. */
export async function listArtifacts(chatId: string): Promise<AttachmentRow[]> {
  if (!isUuid(chatId)) return [];
  return (await getDataStore().artifacts.listByChat(chatId, { origin: 'model' })).map(recordOf);
}

export async function getAttachment(attachmentId: string): Promise<AttachmentRow | null> {
  if (!isUuid(attachmentId)) return null;
  const record = await getDataStore().artifacts.get(attachmentId);
  return record ? recordOf(record) : null;
}

export async function getAttachments(ids: string[]): Promise<AttachmentRow[]> {
  const valid = ids.filter(isUuid);
  if (valid.length === 0) return [];
  return (await getDataStore().artifacts.getMany(valid)).map(recordOf);
}

/** The text extracted at upload (redacted as the model saw it), or null when there is none. */
export async function getAttachmentText(
  attachmentId: string,
  cipher: ContentCipher
): Promise<string | null> {
  if (!isUuid(attachmentId)) return null;
  const text = await getDataStore().artifacts.getText(attachmentId);
  return text ? openText(text, cipher) : null;
}

/**
 * One of a chat's own files, by id or — the way a model knows a file it
 * wrote — by name, the newest of that name. Only the caller's own files
 * in the chat; null for anything else.
 */
export async function findChatAttachment(input: {
  chatId: string;
  ownerSubject: string;
  id: string | null;
  filename: string | null;
}): Promise<AttachmentRow | null> {
  if (!isUuid(input.chatId)) return null;
  if (!input.id && !input.filename) return null;
  // An id that is not one finds nothing.
  if (input.id && !isUuid(input.id)) return null;
  const record = await getDataStore().artifacts.findInChat({
    chatId: input.chatId,
    ownerSubject: input.ownerSubject,
    id: input.id,
    filename: input.id ? null : cleanFilename(input.filename ?? ''),
  });
  return record ? recordOf(record) : null;
}

/** The files uploaded to or produced in one chat, oldest first. */
export async function listAttachments(home: { chatId: string }): Promise<AttachmentRow[]> {
  if (!isUuid(home.chatId)) return [];
  return (await getDataStore().artifacts.listByChat(home.chatId)).map(recordOf);
}

/** The artifacts one space holds, in the order they were attached. */
export async function listSpaceArtifacts(spaceId: string): Promise<SpaceArtifactRow[]> {
  if (!isUuid(spaceId)) return [];
  return (await getDataStore().artifacts.listForSpace(spaceId)).map(spaceRecordOf);
}

/** One artifact as one space holds it, or null when the space does not. */
export async function getSpaceArtifact(
  spaceId: string,
  artifactId: string
): Promise<SpaceArtifactRow | null> {
  if (!isUuid(spaceId) || !isUuid(artifactId)) return null;
  const record = await getDataStore().artifacts.getForSpace(spaceId, artifactId);
  return record ? spaceRecordOf(record) : null;
}

/** The spaces that hold one artifact. */
export async function listReferencesOf(
  artifactId: string
): Promise<{ referenceId: string; spaceId: string; mode: ReferenceMode; addedBy: string }[]> {
  if (!isUuid(artifactId)) return [];
  const rows = await getDataStore().artifacts.listReferences(artifactId);
  return rows.map((row) => ({
    referenceId: row.referenceId,
    spaceId: row.spaceId,
    mode: row.mode === 'always' ? 'always' : 'on_demand',
    addedBy: row.addedBy,
  }));
}

/** Attaches (or re-attaches, keeping the row) an artifact to a space. */
export async function addSpaceReference(input: {
  artifactId: string;
  spaceId: string;
  mode: ReferenceMode;
  addedBy: string;
}): Promise<{ referenceId: string }> {
  return { referenceId: await getDataStore().artifacts.addReference(input) };
}

export async function setReferenceMode(input: {
  artifactId: string;
  spaceId: string;
  mode: ReferenceMode;
}): Promise<boolean> {
  return getDataStore().artifacts.setReferenceMode(input);
}

/** Detaches an artifact from a space; the artifact itself stays. */
export async function removeSpaceReference(input: {
  artifactId: string;
  spaceId: string;
}): Promise<boolean> {
  return getDataStore().artifacts.removeReference(input);
}

/**
 * Deletes the row and then the bytes, its earlier versions' with them; a
 * missing object is not a failure.
 */
export async function deleteAttachment(row: AttachmentRow): Promise<boolean> {
  const artifacts = getDataStore().artifacts;
  // Read before the delete: the version rows go with the artifact's.
  const versions = await artifacts.listVersions(row.id);
  if (!(await artifacts.delete(row.id))) return false;
  const store = await resolveTenantBlobStore();
  if (store.ok) {
    const keys = new Set([row.blobKey, ...versions.map((version) => version.blobKey)]);
    for (const key of keys) await store.val.deleteObject(key);
  }
  return true;
}

/**
 * The blocks a prompt carries for the files sent with it: an excerpt of
 * each file's text (the model reads the rest with chat_read_attachment),
 * and for PDFs and images a document/image block the provider can render
 * — the OpenAI dialect degrades those to a placeholder in its adapter.
 */
export async function attachmentPromptBlocks(
  ownerSubject: string,
  chatId: string,
  attachmentIds: string[],
  cipher: ContentCipher
): Promise<LlmContentBlock[]> {
  const ids = attachmentIds.filter(isUuid);
  if (ids.length === 0 || !isUuid(chatId)) return [];
  const rows = await getDataStore().artifacts.listUnsent({
    ownerSubject,
    chatId,
    artifactIds: ids,
  });
  const settings = await getOrgSettings();
  const threshold = settings.ok ? settings.val.massUploadThreshold : 10;
  if (rows.length > threshold) return [massUploadManifest(rows.map(recordOf))];
  const blocks: LlmContentBlock[] = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    const oversize = row.sizeBytes > PROMPT_FILE_MAX_BYTES;
    const text = !oversize && raw.extractedText ? openText(raw.extractedText, cipher) : null;
    const excerpt = text ? text.slice(0, INLINE_EXCERPT_CHARS) : null;
    const clipped = text !== null && text.length > INLINE_EXCERPT_CHARS;
    blocks.push({
      type: 'text',
      text:
        `<attachment id="${row.id}" name="${row.filename}" type="${row.contentType}" size="${row.sizeBytes}">\n` +
        (oversize
          ? '[over 5 MB, so its contents are not inlined; read it with chat_read_attachment, in pages]'
          : excerpt !== null
            ? `${excerpt}${clipped ? `\n…[${text.length - INLINE_EXCERPT_CHARS} more characters; read on with chat_read_attachment]` : ''}`
            : `[no text could be extracted (${row.extractStatus}); chat_attach_to_sandbox stages the bytes]`) +
        '\n</attachment>',
    });
    const renderable =
      row.contentType === 'application/pdf' ||
      ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(row.contentType);
    if (renderable && !oversize) {
      const object = await readAttachmentBytes(row, cipher);
      if (object.ok) {
        const dataBase64 = Buffer.from(object.val).toString('base64');
        blocks.push(
          row.contentType === 'application/pdf'
            ? { type: 'document', mediaType: row.contentType, dataBase64, title: row.filename }
            : { type: 'image', mediaType: row.contentType, dataBase64 }
        );
      }
    }
  }
  return blocks;
}

/**
 * A mass upload is sent as a list, not as text: hundreds of inlined
 * excerpts would not fit any context window. The model reads each file
 * with chat_read_attachment, one at a time or as its task calls for.
 */
export function massUploadManifest(rows: AttachmentRow[]): LlmContentBlock {
  const lines = rows.map(
    (row) =>
      `- id=${row.id} name="${row.filename}" type=${row.contentType} size=${row.sizeBytes} text=${
        row.extractStatus === 'done'
          ? 'ready'
          : row.extractStatus === NEEDS_OCR
            ? 'ocr-pending'
            : row.extractStatus
      }`
  );
  return {
    type: 'text',
    text:
      `<attachments count="${rows.length}" mode="manifest">\n` +
      `${rows.length} files were attached at once, so their contents are not inlined. ` +
      'Read each with chat_read_attachment (by id, in pages). text=ocr-pending means OCR has not ' +
      'finished for that file yet; text=ocr_failed or unsupported means no text is available ' +
      '(chat_attach_to_sandbox stages the bytes).\n' +
      `${lines.join('\n')}\n</attachments>`,
  };
}
