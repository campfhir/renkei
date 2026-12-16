/**
 * invariant: this starts, lists and steers a transfer; the moving is the
 * worker's (apps/worker/src/handlers/file-transfers.ts), told by a message on
 * the events queue that names the row (docs/streaming-uploads-design.md,
 * "Transfers").
 *
 * security: a transfer is its starter's: only they see it and act on it.
 * Whether they may read the file and write to the destination is decided when
 * it starts, by the caller for the destination (a code space's route or tool;
 * for a share, that the person has connected it) and here for the file.
 *
 * invariant: a copy the person will own (`startCopyTransfer`) is a transfer
 * into the file store itself: an upload is started in their name, which mints
 * the copy's key, and the worker fills it part by part. Cancelling the
 * transfer gives the upload up.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type ActorFields, type FileTransferRecord } from '@renkei/db';
import { webhookEventsQueue } from '@renkei/queue';
import { isString } from '@renkei/guards';
import {
  childPath as fileshareChildPath,
  listSharesWithConnection,
} from '@renkei/connector-fileshares';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { cleanFilename } from '@/lib/chat/attachments';
import {
  abandonUpload,
  startUpload,
  type UploadOutcome,
  type UploadRefusal,
} from '@/lib/uploads/uploads';
import {
  moveFor,
  refusalFor,
  transferStatus,
  type TransferAction,
  type TransferView,
} from './transfers.model';

const COMPONENT = 'transfers';

export const TRANSFER_LIST_LIMIT = 100;

const ok = <T>(val: T): UploadOutcome<T> => ({ ok: true, val });
const refused = (status: number, code: string, message: string) => {
  const refusal: UploadRefusal = { status, code, message };
  return { ok: false as const, refusal };
};

export type Acting = ActorFields;

function enqueue(transferId: string) {
  return webhookEventsQueue().producer.enqueue({
    source: 'filetransfers',
    type: 'move',
    payload: { transferId },
    // invariant: a transfer's slices never overlap, whoever queued them.
    orderingKey: `filetransfer:${transferId}`,
  });
}

/** example: "data/scan.tiff in Billing API", "/in/scan.tiff on Scans". */
function destinationWords(record: FileTransferRecord): string {
  const { path, spaceName, shareName } = record.destination;
  if (record.destinationKind === 'copy') {
    return `your artifacts as ${isString(path) ? path : 'a copy'}`;
  }
  if (record.destinationKind === 'drive') {
    return `${isString(path) ? path : 'a file'} in OneDrive or SharePoint`;
  }
  if (record.destinationKind === 'fileshare') {
    const place = isString(path) ? path : 'a share';
    return isString(shareName) ? `${place} on ${shareName}` : place;
  }
  const place = isString(path) ? path : 'a workspace';
  return isString(spaceName) ? `${place} in ${spaceName}` : place;
}

export function transferView(record: FileTransferRecord): TransferView {
  return {
    id: record.id,
    filename: record.filename,
    sizeBytes: record.sizeBytes,
    offsetBytes: record.offsetBytes,
    status: transferStatus(record.status),
    reason: record.reason,
    destination: destinationWords(record),
    createdAt: record.createdAt.toISOString(),
    finishedAt: record.finishedAt ? record.finishedAt.toISOString() : null,
  };
}

interface Start {
  artifactId: string;
  /** invariant: the space the file is read through; null when no space asked. */
  viaSpaceId: string | null;
  destinationKind: 'workspace' | 'fileshare' | 'drive' | 'copy';
  destination: Record<string, string>;
  /** example: "Billing API at data/scan.tiff", "Scans at /in/scan.tiff". */
  place: string;
}

async function start(acting: Acting, input: Start): Promise<UploadOutcome<TransferView>> {
  if (!isUuid(input.artifactId)) return refused(404, 'not-found', 'No such file.');
  const access = await resolveArtifactAccess(acting.subject, input.artifactId, input.viaSpaceId);
  if (!access) return refused(404, 'not-found', 'No such file.');
  // why: resolving the cipher also mends a missing wrapping of the key for
  // this person, which is how the worker will open it.
  if (access.cipher.unavailable) {
    return refused(
      409,
      'locked',
      'The file cannot be opened right now. Sign in again, then try once more.'
    );
  }
  const transfers = getDataStore().fileTransfers;
  const id = randomUUID();
  const { path } = input.destination;
  await transfers.create({
    id,
    ownerSubject: acting.subject,
    artifactId: access.row.id,
    destinationKind: input.destinationKind,
    destination: { ...input.destination, path: fillName(path ?? '', access.row.filename) },
    filename: access.row.filename,
    sizeBytes: access.row.sizeBytes,
  });
  const about = {
    component: COMPONENT,
    ...acting,
    transferId: id,
    file: access.row.filename,
    bytes: access.row.sizeBytes,
    place: fillName(input.place, access.row.filename),
  };
  const queued = await enqueue(id);
  if (!queued.ok) {
    // why: not left as a row nothing will ever pick up.
    await transfers.transition(id, ['queued'], 'failed', 'It could not be queued.');
    logger.error(
      '{actor} asked for "{file}" to be copied to {place}, but it could not be queued; nothing was copied',
      about
    );
    return refused(503, 'queue', 'The transfer could not be queued. Try again.');
  }
  logger.info('{actor} started copying "{file}" ({bytes} bytes) to {place}', about);
  const created = await transfers.get(id);
  return created ? ok(transferView(created)) : refused(500, 'gone', 'The transfer was not kept.');
}

/**
 * why: the file's own name is known only once the file is read, so this
 * stands in a path for it.
 */
const NAME = '\u0000name';
const fillName = (text: string, filename: string): string => text.replace(NAME, filename);

/**
 * security: the caller has already decided the person may write there and
 * found the checkout.
 */
export function startWorkspaceTransfer(
  acting: Acting,
  input: {
    artifactId: string;
    spaceId: string;
    spaceName: string;
    workspaceId: string;
    path: string;
    /** invariant: the chat to tell when it ends, when a chat asked. */
    chatId?: string | null;
  }
): Promise<UploadOutcome<TransferView>> {
  return start(acting, {
    artifactId: input.artifactId,
    viaSpaceId: input.spaceId,
    destinationKind: 'workspace',
    destination: {
      spaceId: input.spaceId,
      spaceName: input.spaceName,
      workspaceId: input.workspaceId,
      path: input.path,
      ...(input.chatId ? { chatId: input.chatId } : {}),
    },
    place: `${input.spaceName} at ${input.path}`,
  });
}

/**
 * security: the share is written with the person's own credential, piece by
 * piece; the file server decides whether the write lands.
 */
export async function startShareTransfer(
  acting: Acting,
  input: { artifactId: string; shareId: string; folder: string }
): Promise<UploadOutcome<TransferView>> {
  const shares = await listSharesWithConnection(acting.subject);
  if (!shares.ok) return refused(502, 'shares', 'Your shares could not be read. Try again.');
  const entry = shares.val.find((each) => each.share.id === input.shareId);
  if (!entry?.connection) {
    return refused(409, 'not-connected', 'That share is not connected for you.');
  }
  const path = fileshareChildPath(input.folder || '/', NAME);
  return start(acting, {
    artifactId: input.artifactId,
    viaSpaceId: null,
    destinationKind: 'fileshare',
    destination: { shareId: input.shareId, shareName: entry.share.name, path },
    place: `${path} on the share "${entry.share.name}"`,
  });
}

/**
 * security: written with the grant of the Microsoft account named. The caller
 * found the folder with that grant (a tool that minted an upload slot for
 * it).
 */
export function startDriveTransfer(
  acting: Acting,
  input: {
    artifactId: string;
    accountId: string;
    driveId: string;
    parentItemId: string;
    /** vendor: what Graph does when the folder has the name already: rename, replace or fail. */
    ifNameTaken: string;
    /**
     * invariant: set when the file is a project's, moving to the project's
     * SharePoint folder: the worker tells the project when it has arrived.
     */
    projectId?: string;
  }
): Promise<UploadOutcome<TransferView>> {
  return start(acting, {
    artifactId: input.artifactId,
    viaSpaceId: null,
    destinationKind: 'drive',
    destination: {
      accountId: input.accountId,
      driveId: input.driveId,
      parentItemId: input.parentItemId,
      ifNameTaken: input.ifNameTaken,
      path: NAME,
      ...(input.projectId ? { projectId: input.projectId } : {}),
    },
    place: `a drive folder as "${NAME}"`,
  });
}

/** example: "report (copy).pdf", a copy's name when the person gave none. */
function copyName(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? `${filename.slice(0, dot)} (copy)${filename.slice(dot)}` : `${filename} (copy)`;
}

/**
 * why: for a file too large to copy while the person waits, so the same bytes
 * are written under a key of their own in the background.
 *
 * invariant: the copy shows in their artifacts when the last part is in; it
 * is stored without its text, as an upload that large is, and is attached to
 * nothing.
 */
export async function startCopyTransfer(
  acting: Acting,
  input: { artifactId: string; filename: string | null }
): Promise<UploadOutcome<TransferView>> {
  if (!isUuid(input.artifactId)) return refused(404, 'not-found', 'No such file.');
  const access = await resolveArtifactAccess(acting.subject, input.artifactId);
  if (!access) return refused(404, 'not-found', 'No such file.');
  if (access.role === 'owner') {
    return refused(
      400,
      'self',
      'It is yours already; a copy is for a file someone shared with you.'
    );
  }
  const filename = input.filename ? cleanFilename(input.filename) : copyName(access.row.filename);
  const uploader = { subject: acting.subject };
  // why: the upload checks the size against what the organization allows and
  // mints the copy's key; the worker sends its parts.
  const upload = await startUpload(uploader, {
    filename,
    contentType: access.row.contentType,
    sizeBytes: access.row.sizeBytes,
    keep: true,
  });
  if (!upload.ok) return upload;
  const started = await start(acting, {
    artifactId: input.artifactId,
    viaSpaceId: null,
    destinationKind: 'copy',
    destination: { uploadId: upload.val.id, path: filename },
    place: `their artifacts as "${filename}"`,
  });
  if (!started.ok) await abandonUpload(uploader, upload.val.id);
  return started;
}

async function giveUpCopy(record: FileTransferRecord): Promise<void> {
  const { uploadId } = record.destination;
  if (record.destinationKind !== 'copy' || !isString(uploadId)) return;
  await abandonUpload({ subject: record.ownerSubject }, uploadId);
}

export async function listTransfers(
  subject: string,
  only: { spaceId?: string | null } = {}
): Promise<TransferView[]> {
  const records = await getDataStore().fileTransfers.listByOwner(subject, TRANSFER_LIST_LIMIT);
  const wanted = only.spaceId
    ? records.filter((record) => record.destination.spaceId === only.spaceId)
    : records;
  return wanted.map(transferView);
}

/** security: anyone else's transfer reads as not there. */
async function own(subject: string, transferId: string): Promise<FileTransferRecord | null> {
  if (!isUuid(transferId)) return null;
  const record = await getDataStore().fileTransfers.get(transferId);
  return record && record.ownerSubject === subject ? record : null;
}

export async function getTransfer(
  subject: string,
  transferId: string
): Promise<UploadOutcome<TransferView>> {
  const record = await own(subject, transferId);
  return record ? ok(transferView(record)) : refused(404, 'not-found', 'No such transfer.');
}

/**
 * invariant: a pause or cancel takes effect at the worker's next piece; what
 * has reached the workspace stays there, so a resume carries on from it.
 */
export async function actOnTransfer(
  acting: Acting,
  transferId: string,
  action: TransferAction
): Promise<UploadOutcome<TransferView>> {
  const record = await own(acting.subject, transferId);
  if (!record) return refused(404, 'not-found', 'No such transfer.');
  const move = moveFor(action);
  const transfers = getDataStore().fileTransfers;
  const moved = await transfers.transition(transferId, move.from, move.to, null);
  if (!moved) {
    const now = await transfers.get(transferId);
    return refused(409, 'state', refusalFor(action, transferStatus(now?.status ?? record.status)));
  }
  const about = { component: COMPONENT, ...acting, transferId, file: record.filename, action };
  if (action === 'cancel') await giveUpCopy(record);
  if (move.requeue) {
    const queued = await enqueue(transferId);
    if (!queued.ok && action === 'resume') {
      await transfers.transition(
        transferId,
        ['queued'],
        'paused',
        'It could not be queued to carry on. Resume it to try again.'
      );
      logger.error(
        '{actor} resumed the transfer of "{file}", but it could not be queued; it stays paused',
        about
      );
      return refused(503, 'queue', 'The transfer could not be queued. Try again.');
    }
    // why: a cancel that could not be queued is still a cancel: the partial
    // file stays until the sandbox prunes it.
  }
  logger.info('{actor} asked to {action} the transfer of "{file}"', about);
  return ok(transferView(moved));
}

/** invariant: an unfinished transfer nothing has touched for this long is cancelled. */
export const TRANSFER_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
const EXPIRY_SWEEP_MS = 60 * 60 * 1000;

export async function cancelIdleTransfers(now = Date.now(), limit = 50): Promise<number> {
  const transfers = getDataStore().fileTransfers;
  const idle = await transfers.listIdle(new Date(now - TRANSFER_IDLE_MS), limit);
  let cancelled = 0;
  for (const record of idle) {
    const moved = await transfers.transition(
      record.id,
      ['queued', 'running', 'paused'],
      'cancelled',
      'It made no progress for 7 days.'
    );
    if (!moved) continue;
    cancelled += 1;
    await giveUpCopy(record);
    await enqueue(record.id);
  }
  if (cancelled > 0) {
    logger.info('{count} transfer(s) idle for 7 days were cancelled', {
      component: COMPONENT,
      count: cancelled,
    });
  }
  return cancelled;
}

export function startTransferExpirySweep(intervalMs = EXPIRY_SWEEP_MS): () => void {
  const timer = setInterval(() => {
    cancelIdleTransfers().catch((error: unknown) => {
      logger.error('the sweep of idle transfers failed; nothing was cancelled: {error}', {
        component: COMPONENT,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
