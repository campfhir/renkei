/**
 * A file uploaded in parts (docs/streaming-uploads-design.md): started,
 * sent a part at a time, then completed into an artifact. Each part is
 * sealed as it arrives and staged as one block of the file's blob, so no
 * more than a sealing chunk of any file is ever in memory, whatever its
 * size; the blob appears, whole, when the upload completes.
 *
 * The key is chosen at the start. A plain chat upload within the direct
 * attachment limit seals under the chat's key, as a one-shot chat upload
 * does. Everything else (a library or project upload, a kept chat
 * upload, and any file over the direct limit) gets a key of its own,
 * minted at the start so the parts can seal under it.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type UploadRecord } from '@renkei/db';
import { getKeyDomain, getOrgSettings } from '@renkei/settings';
import {
  chatAttachmentKey,
  resolveTenantBlobStore,
  tenantBlobStoreConfigured,
} from '@renkei/blob-store';
import { parseSealedFileHeader, sealedFileLength } from '@renkei/crypto';
import { isRecord, isString } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { isShuttingDown } from '@/lib/shutdown';
import { who } from '@/lib/log-actor';
import { formatByteSize } from '@/lib/byte-size';
import type { Session } from '@/lib/session';
import { resolveChatAccess, resolveProjectAccess } from '@/lib/chat/access';
import { jsonError } from '@/lib/chat/route-support';
import {
  cleanContentType,
  cleanFilename,
  createAttachmentFromStored,
  isReferenceMode,
  toAttachmentView,
  type AttachmentRow,
  type ReferenceMode,
} from '@/lib/chat/attachments';
import { attachUploadToProject } from '@/lib/chat/artifact-library';
import { cipherAsOwner, createKey, deleteKey, wrapKeyUnder } from '@/lib/chat/chat-keys';
import { resourceCipher, type ContentCipher } from '@/lib/chat/content-crypto';
import { createOutboundRedactor } from '@/lib/chat/outbound-redaction';
import type { AttachmentView } from '@/lib/chat/views';
import { missingParts, partBytesFor, partCountFor, partLength } from './plan';

/** An upload not completed in this long is abandoned: Azure drops uncommitted blocks after 7 days. */
export const UPLOAD_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

const SEALED_CONTENT_TYPE = 'application/octet-stream';
const COMPONENT = 'uploads';

/** Why a step was refused, as the route answers it. */
/**
 * Whose upload it is: a signed-in session, or the person an upload slot
 * was minted for (lib/uploads/slot-uploads.ts), who holds its bearer and
 * no session.
 */
export type Uploader = Pick<Session, 'subject'> & Partial<Pick<Session, 'actor'>>;

export interface UploadRefusal {
  status: number;
  code: string;
  message: string;
}

/** What the browser's uploader works from. */
export interface UploadView {
  id: string;
  filename: string;
  sizeBytes: number;
  partBytes: number;
  partCount: number;
  /** The parts that are in, ascending. */
  parts: number[];
  status: string;
  expiresAt: string;
}

/** A step's answer: what it made, or why it was refused. */
export type UploadOutcome<T> = { ok: true; val: T } | { ok: false; refusal: UploadRefusal };

const ok = <T>(val: T): UploadOutcome<T> => ({ ok: true, val });
const refused = (refusal: UploadRefusal): { ok: false; refusal: UploadRefusal } => ({
  ok: false,
  refusal,
});

const refuse = (status: number, code: string, message: string): UploadRefusal => ({
  status,
  code,
  message,
});

export function refusalResponse(refusal: UploadRefusal): Response {
  return jsonError(refusal.status, refusal.code, refusal.message);
}

const NOT_FOUND = refuse(404, 'not-found', 'No such upload');

function viewOf(upload: UploadRecord, parts: number[]): UploadView {
  return {
    id: upload.id,
    filename: upload.filename,
    sizeBytes: upload.sizeBytes,
    partBytes: upload.partBytes,
    partCount: upload.partCount,
    parts,
    status: upload.status,
    expiresAt: upload.expiresAt.toISOString(),
  };
}

/** A test's megabyte parts (`RENKEI_UPLOAD_PART_BYTES`); production leaves it unset. */
function smallestPart(): number | undefined {
  const value = Number(process.env.RENKEI_UPLOAD_PART_BYTES ?? '');
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Starts an upload: checks where the file is going and how large it may
 * be, chooses its key and its part size, and answers with what to send.
 */
export async function startUpload(
  session: Uploader,
  body: unknown
): Promise<UploadOutcome<UploadView>> {
  if (!(await tenantBlobStoreConfigured())) {
    return refused(
      refuse(
        503,
        'uploads-off',
        'File storage is not set up for this organization. An operator can add it under Organization → Storage.'
      )
    );
  }
  const input = isRecord(body) ? body : {};
  const sizeBytes = input.sizeBytes;
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    return refused(refuse(400, 'invalid', 'sizeBytes must say how many bytes the file is.'));
  }
  if (sizeBytes === 0) return refused(refuse(400, 'empty', 'The file is empty.'));
  const filename = cleanFilename(isString(input.filename) ? input.filename : 'file');
  const contentType = cleanContentType(isString(input.contentType) ? input.contentType : null);
  const chatId = isString(input.chatId) ? input.chatId : null;
  const projectId = isString(input.projectId) ? input.projectId : null;
  const keep = input.keep === true;
  const mode: ReferenceMode = isReferenceMode(input.mode) ? input.mode : 'on_demand';

  const chat = chatId && isUuid(chatId) ? await resolveChatAccess(session.subject, chatId) : null;
  if (chatId && (!chat || chat.role !== 'owner')) {
    return refused(refuse(404, 'not-found', 'No such chat'));
  }
  if (projectId) {
    const access = isUuid(projectId)
      ? await resolveProjectAccess(session.subject, projectId)
      : null;
    if (!access) return refused(refuse(404, 'not-found', 'No such project'));
    if (access.role === 'viewer') {
      return refused(refuse(403, 'read-only', 'Only editors can add files to this project.'));
    }
  }

  const settingsResult = await getOrgSettings();
  const directLimit = settingsResult.ok ? settingsResult.val.maxAttachmentBytes : 20_971_520;
  const largest = settingsResult.ok ? settingsResult.val.maxUploadBytes : directLimit;
  const partBytes = partBytesFor(sizeBytes, smallestPart());
  if (sizeBytes > largest || partBytes === null) {
    return refused(refuse(413, 'too-large', `Files are limited to ${formatByteSize(largest)}.`));
  }

  const store = await resolveTenantBlobStore();
  const id = randomUUID();
  const artifactId = randomUUID();
  const blobKey = chatAttachmentKey(await getKeyDomain(), artifactId);
  if (!store.ok || !blobKey.ok) {
    return refused(refuse(503, 'uploads-off', 'File uploads are not configured.'));
  }

  // The chat's key for a plain chat upload small enough to be a direct
  // attachment; a key of its own for everything else.
  const underChat = chat !== null && !keep && !projectId && sizeBytes <= directLimit;
  let cipher: ContentCipher;
  if (underChat) {
    cipher = chat.cipher;
  } else {
    const key = await createKey('artifact', { id: artifactId, ownerSubject: session.subject });
    if (!key) {
      return refused(refuse(500, 'content-key', 'The content encryption key is not available.'));
    }
    cipher = resourceCipher(key);
  }
  const header = cipher.newFileHeader();
  if (!header.ok) {
    return refused(refuse(409, 'content-key', header.err.message ?? 'No encryption key.'));
  }

  const expiresAt = new Date(Date.now() + UPLOAD_LIFETIME_MS);
  const partCount = partCountFor(sizeBytes, partBytes);
  await getDataStore().uploads.start({
    id,
    ownerSubject: session.subject,
    artifactId,
    chatId: chat?.chat.id ?? null,
    projectId,
    mode: projectId ? mode : null,
    keyKind: underChat ? 'chat' : 'artifact',
    blobKey: blobKey.val,
    filename,
    contentType,
    sizeBytes,
    partBytes,
    partCount,
    header: header.val.bytes.toString('base64'),
    expiresAt,
  });
  logger.info('{actor} started uploading "{filename}" ({size}) in {partCount} parts', {
    component: COMPONENT,
    ...who(session),
    uploadId: id,
    artifactId,
    chatId: chat?.chat.id ?? null,
    projectId,
    filename,
    size: formatByteSize(sizeBytes),
    sizeBytes,
    partCount,
  });
  const started = await getDataStore().uploads.get(id);
  return started ? ok(viewOf(started, [])) : refused(NOT_FOUND);
}

/** The person's own upload, or null: nobody else is told there is one. */
async function ownUpload(session: Uploader, uploadId: string): Promise<UploadRecord | null> {
  if (!isUuid(uploadId)) return null;
  const upload = await getDataStore().uploads.get(uploadId);
  return upload && upload.ownerSubject === session.subject ? upload : null;
}

/** Why an upload takes no more parts and cannot complete; null while it can. */
function closedReason(upload: UploadRecord): UploadRefusal | null {
  if (upload.status === 'completed') {
    return refuse(409, 'completed', 'This upload is already complete.');
  }
  if (upload.status !== 'open') return refuse(410, 'abandoned', 'This upload was given up.');
  if (upload.expiresAt.getTime() <= Date.now()) {
    return refuse(410, 'expired', 'This upload took too long and was given up. Start it again.');
  }
  return null;
}

/** Which parts are in: what an uploader resuming after a break asks first. */
export async function uploadStatus(
  session: Uploader,
  uploadId: string
): Promise<UploadOutcome<UploadView>> {
  const upload = await ownUpload(session, uploadId);
  if (!upload) return refused(NOT_FOUND);
  return ok(viewOf(upload, await getDataStore().uploads.parts(upload.id)));
}

/** The cipher an upload's parts seal under, resolved again for each request. */
async function cipherOf(session: Uploader, upload: UploadRecord): Promise<ContentCipher | null> {
  if (upload.keyKind === 'chat') {
    const chat = upload.chatId ? await resolveChatAccess(session.subject, upload.chatId) : null;
    return chat && chat.role === 'owner' ? chat.cipher : null;
  }
  return cipherAsOwner('artifact', { id: upload.artifactId, ownerSubject: upload.ownerSubject });
}

/**
 * `source`, as long as it is exactly `length` bytes: it throws the moment
 * it is not, or when the connection it comes over drops. `fault.seen`
 * then says the body was at fault, not the store it was going to.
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
 * Stores part `index`: the body sealed as it arrives into one block of
 * the file's blob. A part sent again replaces the block, so a retry is
 * safe. A body that is not exactly the part's length stores nothing.
 */
export async function storePart(
  session: Uploader,
  uploadId: string,
  index: number,
  declaredLength: number | null,
  body: AsyncIterable<Uint8Array> | null
): Promise<UploadOutcome<{ index: number }>> {
  const upload = await ownUpload(session, uploadId);
  if (!upload) return refused(NOT_FOUND);
  const closed = closedReason(upload);
  if (closed) return refused(closed);
  const length = partLength(upload, index);
  if (length === null) return refused(refuse(404, 'not-found', 'No such part'));
  if (declaredLength !== length || body === null) {
    return refused(
      refuse(400, 'part-size', `Part ${index} of this upload is exactly ${length} bytes.`)
    );
  }
  const header = parseSealedFileHeader(Buffer.from(upload.header, 'base64'));
  const store = await resolveTenantBlobStore();
  if (!header || !store.ok) {
    return refused(refuse(503, 'uploads-off', 'File uploads are not configured.'));
  }
  const cipher = await cipherOf(session, upload);
  // Part n starts at a chunk boundary: a part is a whole number of chunks.
  const firstChunk = index * (upload.partBytes / header.chunkBytes);
  const fault = { seen: false };
  const sealing = cipher?.sealChunks(
    header,
    exactly(body, length, fault),
    firstChunk,
    index === upload.partCount - 1
  );
  if (!sealing || !sealing.ok) {
    return refused(
      refuse(
        409,
        'content-key',
        'The file cannot be sealed: your encryption key is not connected to this session. Sign in again, then resume.'
      )
    );
  }
  // The header goes in front of the first part's block, so the blocks in
  // order are the sealed file.
  const bare = sealedFileLength(header, length) - header.bytes.byteLength;
  const put =
    index === 0
      ? await store.val.putBlock(
          upload.blobKey,
          index,
          after(header.bytes, sealing.val),
          bare + header.bytes.byteLength
        )
      : await store.val.putBlock(upload.blobKey, index, sealing.val, bare);
  if (!put.ok) {
    logger.warn(
      '{actor} sent part {part} of "{filename}", but it was not stored ({reason}); the part can be sent again',
      {
        component: COMPONENT,
        ...who(session),
        uploadId: upload.id,
        filename: upload.filename,
        part: index,
        reason: put.err.message ?? put.err.type,
      }
    );
    return refused(
      fault.seen
        ? refuse(400, 'incomplete', 'The part was cut short. Send it again.')
        : refuse(502, 'store', 'The file store did not take the part. Send it again.')
    );
  }
  if (!(await getDataStore().uploads.recordPart(upload.id, index))) {
    return refused(refuse(410, 'abandoned', 'This upload was given up.'));
  }
  return ok({ index });
}

export interface CompletedUpload {
  row: AttachmentRow;
  attachment: AttachmentView;
  attached: { mode: ReferenceMode } | null;
}

/**
 * Completes an upload: every part must be in. The blocks become the
 * blob, the artifact row is made (with its text, for a file within the
 * direct limit), and the file is wrapped under its chat and attached to
 * its project as a one-shot upload would be.
 */
export async function completeUpload(
  session: Uploader,
  uploadId: string
): Promise<UploadOutcome<CompletedUpload>> {
  const upload = await ownUpload(session, uploadId);
  if (!upload) return refused(NOT_FOUND);
  const closed = closedReason(upload);
  if (closed) return refused(closed);
  const missing = missingParts(upload, await getDataStore().uploads.parts(upload.id));
  if (missing.length > 0) {
    return refused(
      refuse(
        409,
        'parts-missing',
        `${missing.length} of ${upload.partCount} parts have not arrived yet.`
      )
    );
  }
  const store = await resolveTenantBlobStore();
  if (!store.ok) return refused(refuse(503, 'uploads-off', 'File uploads are not configured.'));
  const cipher = await cipherOf(session, upload);
  if (!cipher || cipher.unavailable) {
    return refused(
      refuse(
        409,
        'content-key',
        'Your encryption key is not connected to this session. Sign in again, then finish the upload.'
      )
    );
  }
  const failed = (reason: string, refusal: UploadRefusal) => {
    logger.error(
      '{actor} finished sending "{filename}" ({size}), but it could not be completed ({reason}); no file was added and the upload can be completed again',
      {
        component: COMPONENT,
        ...who(session),
        uploadId: upload.id,
        artifactId: upload.artifactId,
        filename: upload.filename,
        size: formatByteSize(upload.sizeBytes),
        reason,
      }
    );
    return refused(refusal);
  };

  const committed = await store.val.commitBlocks(
    upload.blobKey,
    upload.partCount,
    SEALED_CONTENT_TYPE
  );
  if (!committed.ok) {
    // A completion that got this far once and then failed has already
    // made the blob; committing again finds no blocks. The blob being
    // there is what matters.
    const there = await store.val.getObjectRange(upload.blobKey, 0, 1);
    if (!there.ok) {
      return failed(
        committed.err.message ?? committed.err.type,
        refuse(502, 'store', 'The file store could not put the file together. Try again.')
      );
    }
    await there.val.body.cancel().catch(() => undefined);
  }

  const settingsResult = await getOrgSettings();
  const settings = settingsResult.ok ? settingsResult.val : null;
  const created = await createAttachmentFromStored({
    id: upload.artifactId,
    ownerSubject: upload.ownerSubject,
    chatId: upload.chatId,
    blobKey: upload.blobKey,
    filename: upload.filename,
    contentType: upload.contentType,
    sizeBytes: upload.sizeBytes,
    directLimit: settings?.maxAttachmentBytes ?? 20_971_520,
    redactor: settings ? createOutboundRedactor(settings) : null,
    cipher,
    key:
      upload.keyKind === 'chat' && upload.chatId
        ? { kind: 'chat', ref: upload.chatId }
        : { kind: 'artifact' },
  });
  if (!created.ok) {
    return failed(
      created.err.message ?? created.err.type,
      created.err.type === 'CONTENT_KEY'
        ? refuse(409, 'content-key', 'The file could not be sealed. Sign in again, then retry.')
        : refuse(500, 'database', 'The file could not be saved.')
    );
  }
  await getDataStore().uploads.complete(upload.id);

  if (upload.keyKind === 'artifact' && upload.chatId) {
    // Readers of the chat open it through the chat's key, as they do the chat.
    await wrapKeyUnder(
      'artifact',
      { id: upload.artifactId, ownerSubject: upload.ownerSubject },
      { kind: 'chat', resourceId: upload.chatId }
    );
  }
  const attached = upload.projectId
    ? await attachUploadToProject({
        actorSubject: session.subject,
        artifactId: upload.artifactId,
        projectId: upload.projectId,
        mode: isReferenceMode(upload.mode) ? upload.mode : 'on_demand',
      })
    : null;
  logger.info('{actor} uploaded "{filename}" ({size}) in {partCount} parts', {
    component: COMPONENT,
    ...who(session),
    uploadId: upload.id,
    artifactId: upload.artifactId,
    chatId: upload.chatId,
    projectId: upload.projectId,
    filename: upload.filename,
    size: formatByteSize(upload.sizeBytes),
    sizeBytes: upload.sizeBytes,
    partCount: upload.partCount,
  });
  return ok({ row: created.val, attachment: toAttachmentView(created.val), attached });
}

/** Drops what an abandoned upload left: its staged blocks, and the key minted for it. */
async function discard(upload: UploadRecord): Promise<void> {
  const store = await resolveTenantBlobStore();
  if (store.ok) await store.val.discardBlocks(upload.blobKey);
  if (upload.keyKind === 'artifact') await deleteKey('artifact', upload.artifactId);
}

/** The person gives an upload up. Saying so twice is not an error. */
export async function abandonUpload(
  session: Uploader,
  uploadId: string
): Promise<UploadOutcome<{ abandoned: boolean }>> {
  const upload = await ownUpload(session, uploadId);
  if (!upload) return refused(NOT_FOUND);
  const abandoned = await getDataStore().uploads.abandon(upload.id);
  if (abandoned) {
    await discard(abandoned);
    logger.info('{actor} gave up uploading "{filename}" ({size})', {
      component: COMPONENT,
      ...who(session),
      uploadId: upload.id,
      filename: upload.filename,
      size: formatByteSize(upload.sizeBytes),
    });
  }
  return ok({ abandoned: abandoned !== null });
}

/**
 * Abandons the uploads nobody completed in time, a batch at a call;
 * answers how many. Their blocks are dropped (Azure would drop them by
 * itself; the disk backend would not) and so are the keys minted for them.
 */
export async function abandonExpiredUploads(limit = 50): Promise<number> {
  let count = 0;
  for (const expired of await getDataStore().uploads.listExpired(limit)) {
    const abandoned = await getDataStore().uploads.abandon(expired.id);
    if (!abandoned) continue;
    await discard(abandoned);
    count += 1;
  }
  return count;
}

/** How often a web process looks for uploads past their expiry. */
const EXPIRY_SWEEP_MS = 60 * 60 * 1000;

/**
 * Starts the expiry sweep on this web process; returns the stop
 * function. It runs here, not in a worker, because dropping an upload's
 * key goes through the key service the web app already talks to.
 */
export function startUploadExpirySweep(intervalMs = EXPIRY_SWEEP_MS): () => void {
  let sweeping = false;
  const tick = async () => {
    if (sweeping || isShuttingDown()) return;
    sweeping = true;
    try {
      const count = await abandonExpiredUploads();
      if (count > 0) {
        logger.info(
          '{count} uploads were not completed within a week and were given up; their parts were dropped',
          { component: COMPONENT, count }
        );
      }
    } catch (error) {
      logger.error(
        'the sweep for uploads past their expiry failed; they wait for the next pass and their parts stay in storage until then: {message}',
        { component: COMPONENT, message: error instanceof Error ? error.message : String(error) }
      );
    } finally {
      sweeping = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
