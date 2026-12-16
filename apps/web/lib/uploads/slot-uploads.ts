/**
 * security: the slot's bearer is the only credential, as on the one-request
 * path (app/api/upload/[slotId]/route.ts): the first request claims the slot
 * (`receiving`, single-use) and starts an upload in the store for the person
 * the slot was minted for (uploads.ts, under a key of their own, opened
 * through their delegation: nobody is signed in here); each part proves the
 * bearer again.
 *
 * why: finishing makes the file the person's artifact and starts its copy to
 * the slot's destination as a transfer (lib/transfers/transfers.ts), so the
 * upload is never lost to a destination that stumbles: the file is in the
 * store, and the transfer is theirs to resume
 * (docs/streaming-uploads-design.md, "Upload slots").
 */

import { getDataStore, type UploadSlotRecord } from '@renkei/db';
import { asRecord, isString } from '@renkei/guards';
import { getOrgSettings } from '@renkei/settings';
import { hashUploadToken } from '@/lib/mcp-tools/upload-slots';
import { readableByteSize } from '@/lib/byte-size';
import { whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';
import { startDriveTransfer, startShareTransfer, type Acting } from '@/lib/transfers/transfers';
import type { TransferView } from '@/lib/transfers/transfers.model';
import { slotRoute } from './slot-plan';
import {
  completeUpload,
  startUpload,
  storePart,
  type CompletedUpload,
  type UploadOutcome,
  type UploadRefusal,
  type UploadView,
} from './uploads';

const COMPONENT = 'uploads/slot';

/** security: wrong token, expired, already used, not receiving or no such slot: one answer. */
const NOT_VALID: UploadRefusal = {
  status: 410,
  code: 'slot',
  message: 'This upload link is not valid (wrong token, expired, or already used).',
};
const refused = (refusal: UploadRefusal) => ({ ok: false as const, refusal });

async function directLimit(): Promise<number> {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.maxAttachmentBytes : 20_971_520;
}

/** invariant: the upload a receiving slot's parts go to is kept on the slot's destination. */
function uploadIdOf(slot: UploadSlotRecord): string | null {
  const { uploadId } = asRecord(slot.destination);
  return isString(uploadId) ? uploadId : null;
}

async function receivingSlot(
  slotId: string,
  token: string
): Promise<{ slot: UploadSlotRecord; uploadId: string } | null> {
  if (!isUuid(slotId) || !token) return null;
  const slot = await getDataStore().uploadSlots.receiving(slotId, hashUploadToken(token));
  const uploadId = slot ? uploadIdOf(slot) : null;
  return slot && uploadId ? { slot, uploadId } : null;
}

/**
 * invariant: a slot that cannot take the file this way is spent all the same,
 * with why, as a one-request upload that fails is.
 */
export async function startSlotUpload(
  slotId: string,
  token: string,
  sizeBytes: unknown
): Promise<UploadOutcome<UploadView>> {
  const slots = getDataStore().uploadSlots;
  const slot = isUuid(slotId) && token ? await slots.receive(slotId, hashUploadToken(token)) : null;
  if (!slot) return refused(NOT_VALID);
  const fail = async (refusal: UploadRefusal) => {
    await slots.finish(slot.id, { ok: false, detail: refusal.message });
    return refused(refusal);
  };
  const size = typeof sizeBytes === 'number' && Number.isSafeInteger(sizeBytes) ? sizeBytes : 0;
  const route = slotRoute(slot, size, await directLimit());
  if (route.how === 'refused') {
    return fail(
      route.why === 'empty'
        ? { status: 400, code: 'empty', message: 'The file is empty.' }
        : {
            status: 413,
            code: 'too-large',
            message: `The file exceeds this upload's ${readableByteSize(slot.maxBytes)} limit.`,
          }
    );
  }
  if (route.how === 'one-request') {
    return fail({
      status: 400,
      code: 'one-request',
      message: 'A file this small is sent in one request, not in parts.',
    });
  }
  const started = await startUpload(
    { subject: slot.subject },
    {
      filename: slot.filename,
      contentType: slot.contentType ?? 'application/octet-stream',
      sizeBytes: size,
      keep: true,
    }
  );
  if (!started.ok) return fail(started.refusal);
  await slots.setDestination(slot.id, {
    ...asRecord(slot.destination),
    uploadId: started.val.id,
  });
  return started;
}

export async function storeSlotPart(
  slotId: string,
  token: string,
  index: number,
  declaredLength: number | null,
  body: AsyncIterable<Uint8Array> | null
): Promise<UploadOutcome<{ index: number }>> {
  const receiving = await receivingSlot(slotId, token);
  if (!receiving) return refused(NOT_VALID);
  return storePart(
    { subject: receiving.slot.subject },
    receiving.uploadId,
    index,
    declaredLength,
    body
  );
}

async function forward(
  acting: Acting,
  slot: UploadSlotRecord,
  artifactId: string
): Promise<UploadOutcome<TransferView>> {
  const destination = asRecord(slot.destination);
  if (slot.kind === 'fileshare-file') {
    return startShareTransfer(acting, {
      artifactId,
      shareId: isString(destination.shareId) ? destination.shareId : '',
      folder: isString(destination.path) ? destination.path : '/',
    });
  }
  const { driveId, parentItemId, ifNameTaken } = destination;
  if (!isString(driveId) || !isString(parentItemId)) {
    return refused({
      status: 500,
      code: 'destination',
      message: 'The upload slot carries no drive destination.',
    });
  }
  return startDriveTransfer(acting, {
    artifactId,
    accountId: slot.accountId,
    driveId,
    parentItemId,
    ifNameTaken: isString(ifNameTaken) && ifNameTaken ? ifNameTaken : 'rename',
  });
}

export interface FinishedSlotUpload {
  ok: boolean;
  detail: string;
  stored: CompletedUpload;
  transfer: TransferView | null;
}

/**
 * invariant: the slot ends `completed` when the copy is on its way, `failed`
 * (the file kept all the same) when it could not be started.
 */
export async function finishSlotUpload(
  slotId: string,
  token: string
): Promise<UploadOutcome<FinishedSlotUpload>> {
  const receiving = await receivingSlot(slotId, token);
  if (!receiving) return refused(NOT_VALID);
  const { slot, uploadId } = receiving;
  // why: parts still missing leave the slot receiving: they may yet be sent.
  const stored = await completeUpload({ subject: slot.subject }, uploadId);
  if (!stored.ok) return stored;

  const acting = await whoIs(slot.subject);
  const about = {
    component: COMPONENT,
    ...acting,
    slotId: slot.id,
    kind: slot.kind,
    filename: slot.filename,
    bytes: stored.val.row.sizeBytes,
  };
  const transfer = await forward(acting, slot, stored.val.row.id);
  const detail = transfer.ok
    ? `Stored "${slot.filename}"; it is being copied to ${transfer.val.destination} in the background. Its progress is under Artifacts.`
    : `Stored "${slot.filename}" among your artifacts, but its copy could not be started: ${transfer.refusal.message}`;
  await getDataStore().uploadSlots.finish(slot.id, { ok: transfer.ok, detail });
  logger[transfer.ok ? 'info' : 'warn'](
    transfer.ok
      ? 'The upload link {actor} requested for "{filename}" received {bytes} bytes in parts; the file is stored and its copy has started'
      : 'The upload link {actor} requested for "{filename}" received {bytes} bytes in parts; the file is stored, but its copy was not started: {detail}',
    { ...about, detail }
  );
  return {
    ok: true,
    val: {
      ok: transfer.ok,
      detail,
      stored: stored.val,
      transfer: transfer.ok ? transfer.val : null,
    },
  };
}
