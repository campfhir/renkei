/**
 * The filetransfers/move handler: a stored file on its way into a code
 * workspace's checkout, onto a network share, into a OneDrive or
 * SharePoint folder, or into a copy of itself that someone else owns, in
 * the background
 * (docs/streaming-uploads-design.md, "Transfers"). The queue message is a
 * bare { transferId } pointer; the file_transfers row says what is moving
 * and where to.
 *
 * One delivery moves a SLICE: pieces of the file, opened from the store a
 * range at a time and passed on to the destination at their offset, until
 * the file is whole or the slice's time is up — well inside the queue's
 * lease — and then the handler queues the next slice. Nothing is held: a
 * file of any size moves in the memory of one piece's chunks.
 *
 * The destination's own count of what has arrived is the truth
 * (worker-sandbox's upload-part, the shares worker's write-part, both a
 * partial file beside the target; for a drive, Graph's upload session,
 * whose address is kept on the row sealed under the file's own key; for
 * a copy, the parts its upload has recorded): a piece that starts
 * elsewhere comes
 * back with where to carry on, so a slice that died, a redelivery and a
 * resume after a pause all pick up where the bytes really are. The row's
 * offset is only what the person is shown.
 *
 * A transfer the person paused or cancelled stops at the next piece
 * (`progress` says so); a cancel queues one more message, and that
 * delivery removes the partial file. A key that will not open because their sign-in
 * lapsed pauses it with the reason; resuming is theirs.
 */

import { getDataStore, type ArtifactRecord, type FileTransferRecord } from '@renkei/db';
import { resolveTenantBlobStore, type BlobStore } from '@renkei/blob-store';
import {
  decrypt,
  encrypt,
  openFileChunks,
  parseSealedFileHeader,
  sealedFileSpan,
  SEALED_FILE_HEADER_MAX_BYTES,
  type SealedFileHeader,
} from '@renkei/crypto';
import { delegateClient } from '@renkei/delegate-client';
import { isRecord, isString } from '@renkei/guards';
import { webhookEventsQueue } from '@renkei/queue';
import {
  clientFailure,
  sbWorkspaceUploadCancel,
  sbWorkspaceUploadPart,
  type WireUploadPart,
} from '@renkei/sandbox-client';
import { fsDiscardPart, fsWritePart, type FileshareClientError } from '@renkei/fileshares-client';
import {
  commitUploadBlocks,
  missingParts,
  partLength,
  sealPartWith,
  storeUploadPart,
} from '@renkei/uploads';
import {
  graphCancelUploadSession,
  graphOpenUploadSession,
  graphSendSessionPiece,
  UPLOAD_SESSION_PIECE_BYTES,
} from '@renkei/connector-microsoft';
import type { AuthedFetch } from '@renkei/delegate-client';
import { resolveMicrosoftAccess } from './microsoft-access';
import type { EventHandler } from '../handlers';
import { insertChatNote } from './chat-note';
import { projectFileArrived } from './project-file-arrived';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

const COMPONENT = 'filetransfers/move';

/** One piece handed to a checkout or a share: read, opened and sent as a stream. */
export const TRANSFER_PIECE_BYTES = 32 * 1_048_576;
/** A drive's piece is the size Graph takes in one request, and is held in memory once. */
async function pieceBytesFor(destination: TransferDestination): Promise<number> {
  if (destination.kind === 'drive') return UPLOAD_SESSION_PIECE_BYTES;
  if (destination.kind !== 'copy') return TRANSFER_PIECE_BYTES;
  // A copy is written in the parts its upload was planned in.
  const upload = await getDataStore().uploads.get(destination.uploadId);
  return upload?.partBytes ?? TRANSFER_PIECE_BYTES;
}
/** How long one delivery works before it queues the next: well inside the queue's lease. */
export const TRANSFER_SLICE_MS = 4 * 60_000;
/** Deliveries a slice that keeps failing gets before the transfer pauses (the queue's own limit). */
const LAST_ATTEMPT = 5;

/** Where a transfer goes: a code space's checkout, a folder's file on a share, or a drive folder. */
export type TransferDestination =
  | {
      kind: 'workspace';
      spaceId: string;
      workspaceId: string;
      path: string;
      /** The chat to tell when it ends, if a chat asked for it. */
      chatId: string | null;
    }
  | { kind: 'fileshare'; shareId: string; path: string; chatId: string | null }
  | {
      kind: 'drive';
      /** The Microsoft account whose grant writes it. */
      accountId: string;
      driveId: string;
      parentItemId: string;
      /** What Graph does when the folder already has the name: rename, replace or fail. */
      ifNameTaken: string;
      /** The file's name, which is all a drive folder shows of where it is. */
      path: string;
      chatId: string | null;
      /** The project whose file this is, on its way to the project's SharePoint folder. */
      projectId: string | null;
    }
  | {
      /** A copy of the file under a key of the copier's own: an upload in the store (@renkei/uploads). */
      kind: 'copy';
      uploadId: string;
      /** The file it is a copy of, for its summary and search terms. */
      sourceId: string;
      /** The copy's name. */
      path: string;
      chatId: string | null;
    };

/**
 * What a destination must find again at its next piece, in another
 * process: a drive's upload session. The handler keeps it on the row,
 * sealed under the file's key.
 */
export interface Kept {
  value: string | null;
  keep(value: string | null): Promise<void>;
}

function destinationOf(transfer: FileTransferRecord): TransferDestination | null {
  const { spaceId, workspaceId, shareId, path, chatId } = transfer.destination;
  const chat = isString(chatId) ? chatId : null;
  if (!isString(path)) return null;
  const { accountId, driveId, parentItemId, ifNameTaken, uploadId, projectId } =
    transfer.destination;
  if (transfer.destinationKind === 'copy' && isString(uploadId)) {
    return { kind: 'copy', uploadId, sourceId: transfer.artifactId, path, chatId: chat };
  }
  if (transfer.destinationKind === 'workspace' && isString(spaceId) && isString(workspaceId)) {
    return { kind: 'workspace', spaceId, workspaceId, path, chatId: chat };
  }
  if (transfer.destinationKind === 'fileshare' && isString(shareId)) {
    return { kind: 'fileshare', shareId, path, chatId: chat };
  }
  if (
    transfer.destinationKind === 'drive' &&
    isString(accountId) &&
    isString(driveId) &&
    isString(parentItemId)
  ) {
    const conflict = isString(ifNameTaken) ? ifNameTaken : 'rename';
    return {
      kind: 'drive',
      accountId,
      driveId,
      parentItemId,
      ifNameTaken: conflict,
      path,
      chatId: chat,
      projectId: isString(projectId) ? projectId : null,
    };
  }
  return null;
}

const NOUN = {
  workspace: 'workspace',
  fileshare: 'share',
  drive: 'drive',
  copy: 'file store',
} as const;

/** The place in a sentence: "the workspace at data/scan.tiff", "the share at /in/scan.tiff". */
function placeOf(destination: TransferDestination): string {
  if (destination.kind === 'drive') return `the drive folder as ${destination.path}`;
  if (destination.kind === 'copy') return `your artifacts as ${destination.path}`;
  return `the ${NOUN[destination.kind]} at ${destination.path}`;
}

export type OpenedKey = { ok: true; key: Buffer } | { ok: false; lapsed: boolean };

export type PieceAnswer =
  | {
      ok: true;
      /** `item` is the file as a drive holds it, with the last piece in. */
      val: WireUploadPart & { item?: Record<string, unknown> };
    }
  | { ok: false; status: number; message: string };

/** What the handler reaches outside itself for; tests pass their own. */
export interface FileTransferDeps {
  blobStore(): Promise<BlobStore | null>;
  openKey(artifact: ArtifactRecord, subject: string): Promise<OpenedKey>;
  /** The key a copy is sealed under: the new artifact's own, opened as its owner. */
  openCopyKey(artifactId: string, ownerSubject: string): Promise<OpenedKey>;
  /** `subject` is whose transfer it is: a share is written with their own credential. */
  sendPiece(
    destination: TransferDestination,
    subject: string,
    offset: number,
    total: number,
    body: ReadableStream<Uint8Array>,
    kept: Kept
  ): Promise<PieceAnswer>;
  /** Drops what the destination holds of a file that will not be finished. */
  discard(destination: TransferDestination, subject: string, kept: Kept): Promise<void>;
  enqueueNext(transferId: string): Promise<boolean>;
  note(chatId: string, text: string): Promise<void>;
  now(): number;
}

/**
 * The key the file's chunks open under, as the person who started the
 * transfer and then as the owner of what holds the key — the order the
 * web app reads in (apps/web/lib/chat/chat-keys.ts).
 */
async function openKey(artifact: ArtifactRecord, subject: string): Promise<OpenedKey> {
  const store = getDataStore();
  let ref: { kind: 'artifact' | 'chat' | 'space'; resourceId: string };
  let owner: string | null;
  if (artifact.keyKind === 'chat' && artifact.keyRef) {
    ref = { kind: 'chat', resourceId: artifact.keyRef };
    owner = (await store.chats.get(artifact.keyRef))?.ownerSubject ?? null;
  } else if (artifact.keyKind === 'space' && artifact.keyRef) {
    ref = { kind: 'space', resourceId: artifact.keyRef };
    owner = (await store.spaces.get(artifact.keyRef))?.ownerSubject ?? null;
  } else {
    ref = { kind: 'artifact', resourceId: artifact.id };
    owner = artifact.ownerSubject;
  }
  let lapsed = false;
  for (const who of owner && owner !== subject ? [subject, owner] : [subject]) {
    const key = await delegateClient().openResourceKey(ref, who);
    if (key.ok) return { ok: true, key: key.val.key };
    if (key.err.type === 'NEEDS_DELEGATION' || key.err.type === 'NEEDS_SESSION') lapsed = true;
  }
  return { ok: false, lapsed };
}

/** A share's refusal as a status and words: the worker's own status, or 502 when it was not reached. */
function shareFailure(error: FileshareClientError): { status: number; message: string } {
  if (error.kind === 'unconfigured') {
    return { status: 503, message: 'File shares are not configured on this deployment.' };
  }
  if (error.kind === 'unreachable') {
    return { status: 502, message: 'The file share service could not be reached.' };
  }
  if (error.type === 'not_connected') {
    return { status: 403, message: 'Connect the share with your own account first.' };
  }
  return {
    status: error.status,
    message: error.message ?? `The share refused it (${error.type}).`,
  };
}

const moved = (offset: number): PieceAnswer => ({
  ok: true,
  val: { offset, done: false, moved: true },
});

/**
 * One piece into a drive folder through Graph's upload session. The
 * session is opened at the file's start and its address kept; a piece
 * for a session that is not there (never opened, or forgotten by Graph
 * after days idle) starts the file again.
 */
async function sendDrivePiece(
  destination: Extract<TransferDestination, { kind: 'drive' }>,
  offset: number,
  total: number,
  body: ReadableStream<Uint8Array>,
  kept: Kept
): Promise<PieceAnswer> {
  if (total === 0) {
    await body.cancel();
    return { ok: false, status: 400, message: 'An empty file cannot be sent to a drive this way.' };
  }
  let uploadUrl = kept.value;
  if (!uploadUrl) {
    if (offset !== 0) {
      await body.cancel();
      return moved(0);
    }
    let auth: AuthedFetch;
    try {
      auth = (await resolveMicrosoftAccess(destination.accountId)).auth;
    } catch (error) {
      await body.cancel();
      const message = error instanceof Error ? error.message : String(error);
      // Disconnected is theirs to mend; anything else may pass.
      return message.startsWith('no microsoft grant')
        ? { ok: false, status: 403, message: 'Microsoft is no longer connected. Connect it again.' }
        : { ok: false, status: 502, message };
    }
    const opened = await graphOpenUploadSession(
      auth,
      `/drives/${destination.driveId}/items/${destination.parentItemId}:/${encodeURIComponent(destination.path)}:/createUploadSession`,
      {
        item: {
          '@microsoft.graph.conflictBehavior': destination.ifNameTaken,
          name: destination.path,
        },
      },
      { lane: 'background' }
    );
    if (!opened.ok) {
      await body.cancel();
      const status = typeof opened.err.cause === 'number' ? opened.err.cause : 502;
      return { ok: false, status, message: opened.err.message ?? 'Graph did not open an upload.' };
    }
    uploadUrl = opened.val;
    await kept.keep(uploadUrl);
  }
  const piece = await collected(chunksOf(body));
  // fetch sends a view on a plain ArrayBuffer.
  const bytes = new Uint8Array(piece.byteLength);
  bytes.set(piece);
  const sent = await graphSendSessionPiece(uploadUrl, { offset, total, bytes });
  switch (sent.kind) {
    case 'taken':
      return { ok: true, val: { offset: sent.offset, done: false, moved: false } };
    case 'done':
      await kept.keep(null);
      return { ok: true, val: { offset: total, done: true, moved: false, item: sent.item } };
    case 'moved':
      return moved(sent.offset);
    case 'gone':
      await kept.keep(null);
      return moved(0);
    default:
      // 507 is the drive's own "no room".
      return { ok: false, status: sent.status === 507 ? 413 : sent.status, message: sent.message };
  }
}

/**
 * One part of a copy: the file's plain bytes sealed under the copy's own
 * key into a block of its blob, as an upload's part is
 * (`storeUploadPart`). The parts the upload has recorded say where the
 * copy is; with the last one in, the blocks become the blob and the copy
 * becomes the copier's artifact.
 */
async function sendCopyPiece(
  deps: FileTransferDeps,
  destination: Extract<TransferDestination, { kind: 'copy' }>,
  offset: number,
  total: number,
  body: ReadableStream<Uint8Array>
): Promise<PieceAnswer> {
  const refuse = async (status: number, message: string): Promise<PieceAnswer> => {
    await body.cancel();
    return { ok: false, status, message };
  };
  const data = getDataStore();
  const upload = await data.uploads.get(destination.uploadId);
  if (!upload) return refuse(410, 'The copy was given up.');
  if (upload.status === 'completed') {
    await body.cancel();
    return { ok: true, val: { offset: total, done: true, moved: false } };
  }
  if (upload.status !== 'open') return refuse(410, 'The copy was given up.');
  const store = await deps.blobStore();
  if (!store) return refuse(503, 'File storage is not configured.');

  const missing = missingParts(upload, await data.uploads.parts(upload.id));
  const next = missing[0];
  if (next !== undefined) {
    const at = next * upload.partBytes;
    if (offset !== at) {
      await body.cancel();
      return moved(at);
    }
    const opened = await deps.openCopyKey(upload.artifactId, upload.ownerSubject);
    if (!opened.ok) {
      return refuse(opened.lapsed ? 401 : 500, 'The key for the copy did not open.');
    }
    const header = parseSealedFileHeader(Buffer.from(upload.header, 'base64'));
    const stored = await storeUploadPart(
      store,
      upload,
      next,
      partLength(upload, next),
      chunksOf(body),
      header ? sealPartWith(header.keyId, opened.key) : null
    );
    if (!stored.ok) {
      if (stored.why === 'abandoned')
        return { ok: false, status: 410, message: 'The copy was given up.' };
      const transient = stored.why === 'store' || stored.why === 'cut-short';
      return {
        ok: false,
        status: transient ? 502 : 500,
        message: `the copy's part ${next} was not stored (${stored.why})`,
      };
    }
    if (missing.length > 1) {
      const after = missing[1] ?? next + 1;
      return {
        ok: true,
        val: { offset: Math.min(after * upload.partBytes, total), done: false, moved: false },
      };
    }
  } else {
    await body.cancel();
  }

  // Every part is in: the blob, the row, and the upload closed.
  const committed = await commitUploadBlocks(store, upload);
  if (!committed.ok) return { ok: false, status: 502, message: committed.detail };
  if (!(await data.artifacts.get(upload.artifactId))) {
    await data.artifacts.create({
      id: upload.artifactId,
      ownerSubject: upload.ownerSubject,
      chatId: null,
      messageId: null,
      origin: 'upload',
      keyKind: 'artifact',
      keyRef: null,
      blobKey: upload.blobKey,
      filename: upload.filename,
      contentType: upload.contentType,
      sizeBytes: upload.sizeBytes,
      // A file this large is stored without its text, as an upload of it is.
      extractedText: null,
      extractStatus: 'too_large',
      digestStatus: 'none',
    });
    // The same bytes are about the same things: the summary comes across.
    const source = await data.artifacts.get(destination.sourceId);
    if (source && source.digestStatus === 'done' && source.summary !== null) {
      await data.artifacts.copyDigest({
        targetId: upload.artifactId,
        sourceId: source.id,
        summary: source.summary,
        keywords: source.keywords,
      });
    }
  }
  await data.uploads.complete(upload.id);
  return { ok: true, val: { offset: total, done: true, moved: false } };
}

const defaults: FileTransferDeps = {
  async blobStore() {
    const store = await resolveTenantBlobStore();
    return store.ok ? store.val : null;
  },
  openKey,
  async openCopyKey(artifactId, ownerSubject) {
    const key = await delegateClient().openResourceKey(
      { kind: 'artifact', resourceId: artifactId },
      ownerSubject
    );
    if (key.ok) return { ok: true, key: key.val.key };
    const lapsed = key.err.type === 'NEEDS_DELEGATION' || key.err.type === 'NEEDS_SESSION';
    return { ok: false, lapsed };
  },
  async sendPiece(destination, subject, offset, total, body, kept) {
    if (destination.kind === 'drive') return sendDrivePiece(destination, offset, total, body, kept);
    // A copy's pieces are the handler's own (sendCopyPiece): they need its store and keys.
    if (destination.kind === 'copy') {
      await body.cancel();
      return { ok: false, status: 500, message: 'A copy is not sent through here.' };
    }
    if (destination.kind === 'fileshare') {
      const sent = await fsWritePart({ shareId: destination.shareId, subject }, destination.path, {
        offset,
        total,
        body,
      });
      return sent.ok ? sent : { ok: false, ...shareFailure(sent.err) };
    }
    const sent = await sbWorkspaceUploadPart(
      { subject: `code-space:${destination.spaceId}` },
      { id: destination.workspaceId, path: destination.path, offset, total, body }
    );
    return sent.ok ? sent : { ok: false, ...clientFailure(sent.err) };
  },
  async discard(destination, subject, kept) {
    if (destination.kind === 'copy') {
      // The web app gave the upload up when the person cancelled; a block
      // a piece wrote after that goes here.
      const [upload, store] = await Promise.all([
        getDataStore().uploads.get(destination.uploadId),
        defaults.blobStore(),
      ]);
      if (upload && upload.status !== 'completed' && store)
        await store.discardBlocks(upload.blobKey);
      return;
    }
    if (destination.kind === 'drive') {
      if (kept.value) await graphCancelUploadSession(kept.value);
      await kept.keep(null);
      return;
    }
    if (destination.kind === 'fileshare') {
      await fsDiscardPart({ shareId: destination.shareId, subject }, destination.path);
      return;
    }
    await sbWorkspaceUploadCancel(
      { subject: `code-space:${destination.spaceId}` },
      { id: destination.workspaceId, path: destination.path }
    );
  },
  async enqueueNext(transferId) {
    return (await enqueueFileTransfer(transferId)).ok;
  },
  note: insertChatNote,
  now: () => Date.now(),
};

/** Queues a transfer's next slice (the web app's start and resume use the same message). */
export function enqueueFileTransfer(transferId: string) {
  return webhookEventsQueue().producer.enqueue({
    source: 'filetransfers',
    type: 'move',
    payload: { transferId },
    // A transfer's slices never overlap, whoever queued them.
    orderingKey: `filetransfer:${transferId}`,
  });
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

async function collected(source: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return Buffer.concat(parts);
}

/** `length` bytes of `source` after its first `skip`; a source that ends sooner throws. */
async function* trimmed(
  source: AsyncIterable<Uint8Array>,
  skip: number,
  length: number
): AsyncGenerator<Uint8Array> {
  let toSkip = skip;
  let left = length;
  for await (const part of source) {
    if (left === 0) break;
    let piece = part;
    if (toSkip > 0) {
      const dropped = Math.min(toSkip, piece.byteLength);
      toSkip -= dropped;
      piece = piece.subarray(dropped);
    }
    if (piece.byteLength === 0) continue;
    if (piece.byteLength > left) piece = piece.subarray(0, left);
    left -= piece.byteLength;
    yield piece;
  }
  if (left > 0) throw new Error('the stored file ended before its size');
}

function streamOf(source: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const iterator = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

async function* nothing(): AsyncGenerator<Uint8Array> {}

/**
 * What the transfer's destination asked to have kept, opened with the
 * file's key, and the way to keep something new: on the row's
 * destination as `session`, sealed so that only who can open the file
 * can use it.
 */
function keptWith(transfer: FileTransferRecord, key: Buffer): Kept {
  const aad = `filetransfer:${transfer.id}`;
  const sealed = transfer.destination.session;
  const open = isString(sealed) ? decrypt(sealed, key, aad) : null;
  const kept: Kept = {
    value: open?.ok ? open.val : null,
    async keep(value) {
      kept.value = value;
      const { session: _old, ...rest } = transfer.destination;
      await getDataStore().fileTransfers.setDestination(
        transfer.id,
        value === null ? rest : { ...rest, session: encrypt(value, key, aad) }
      );
    },
  };
  return kept;
}

/** The same for a transfer whose slice is not being worked: null when the file's key will not open. */
async function keptFor(transfer: FileTransferRecord, deps: FileTransferDeps): Promise<Kept | null> {
  if (!isString(transfer.destination.session)) return null;
  const artifact = await getDataStore().artifacts.get(transfer.artifactId);
  if (!artifact) return null;
  const opened = await deps.openKey(artifact, transfer.ownerSubject);
  return opened.ok ? keptWith(transfer, opened.key) : null;
}

/** A slice's fault that the next delivery may not meet: the queue brings it again. */
class Transient extends Error {}

export function createFileTransferHandler(overrides: Partial<FileTransferDeps> = {}): EventHandler {
  const deps: FileTransferDeps = { ...defaults, ...overrides };

  return async (event) => {
    const payload = isRecord(event.payload) ? event.payload : {};
    const transferId = isString(payload.transferId) ? payload.transferId : '';
    const transfers = getDataStore().fileTransfers;
    const transfer = transferId ? await transfers.get(transferId) : null;
    // A cancelled one is told here once more, after any slice that was
    // in hand (a transfer's messages never overlap): what the destination
    // holds of it goes.
    if (transfer?.status === 'cancelled') {
      const left = destinationOf(transfer);
      if (left) {
        const kept = await keptFor(transfer, deps).catch(() => null);
        await deps
          .discard(
            left,
            transfer.ownerSubject,
            kept ?? { value: null, keep: async () => undefined }
          )
          .catch(() => undefined);
      }
      return;
    }
    // Paused or ended since this was queued: nothing to move.
    if (!transfer || (transfer.status !== 'queued' && transfer.status !== 'running')) {
      return 'skipped';
    }
    const actor = await whoIs(transfer.ownerSubject);
    const about = { component: COMPONENT, ...actor, transferId, file: transfer.filename };

    /** Ends it for good, with why in words for the person. */
    const fail = async (reason: string, detail: string): Promise<void> => {
      await transfers.transition(transferId, ['queued', 'running'], 'failed', reason);
      logger.warn(
        'the transfer of "{file}" for {actor} failed ({detail}); the file was not copied',
        { ...about, detail }
      );
      const place = destinationOf(transfer);
      await tell(
        transfer,
        `"${transfer.filename}" could not be copied to ${place ? placeOf(place) : 'where it was going'}: ${reason}`
      );
    };
    const pause = async (reason: string, detail: string): Promise<void> => {
      await transfers.transition(transferId, ['queued', 'running'], 'paused', reason);
      logger.warn(
        'the transfer of "{file}" for {actor} paused ({detail}); it carries on when resumed',
        { ...about, detail }
      );
    };
    const tell = async (of: FileTransferRecord, text: string): Promise<void> => {
      const chatId = destinationOf(of)?.chatId;
      if (!chatId) return;
      try {
        await deps.note(chatId, text);
      } catch (error) {
        logger.warn(
          'the chat of {actor} could not be told about the transfer of "{file}"; the transfers list still shows it: {error}',
          { ...about, error: error instanceof Error ? error.message : String(error) }
        );
      }
    };

    const destination = destinationOf(transfer);
    if (!destination) {
      await fail('It names no place this version can put a file.', 'unknown destination');
      return;
    }
    const artifact = await getDataStore().artifacts.get(transfer.artifactId);
    if (!artifact) {
      await fail('The file was deleted.', 'the artifact is gone');
      return;
    }
    const store = await deps.blobStore();
    if (!store) {
      await fail('File storage is not configured.', 'no blob store');
      return;
    }
    /** A project's file is in its SharePoint folder: the project is told, and its own copy goes. */
    const arrived = async (
      of: FileTransferRecord,
      projectId: string,
      driveId: string,
      item: Record<string, unknown>
    ): Promise<void> => {
      try {
        await projectFileArrived({ projectId, driveId, transfer: of, item }, store);
      } catch (error) {
        logger.error(
          '"{file}" of {actor} is in SharePoint, but its project could not be told ({error}); the project still keeps its own copy',
          { ...about, projectId, error: error instanceof Error ? error.message : String(error) }
        );
      }
    };
    const opened = await deps.openKey(artifact, transfer.ownerSubject);
    if (!opened.ok) {
      if (opened.lapsed) await pause('Sign in again, then resume it.', 'the key needs a sign-in');
      else await fail('The file could not be opened.', 'the key did not open');
      return;
    }

    const total = artifact.sizeBytes;
    let header: SealedFileHeader | null = null;
    if (total > 0) {
      const front = await store.getObjectRange(artifact.blobKey, 0, SEALED_FILE_HEADER_MAX_BYTES);
      if (!front.ok) {
        if (front.err.type === 'NOT_FOUND') {
          await fail('The file is no longer in storage.', 'the blob is gone');
          return;
        }
        throw new Error(`the store did not answer for the file's start: ${front.err.message}`);
      }
      header = parseSealedFileHeader(await collected(chunksOf(front.val.body)));
      if (!header) {
        // Sealed in one pass, before files were sealed in chunks: always a small file.
        await fail(
          'It is stored in an older form; add it to the space from the chat instead.',
          'not sealed in chunks'
        );
        return;
      }
    }

    const kept = keptWith(transfer, opened.key);
    const pieceBytes = await pieceBytesFor(destination);
    const deadline = deps.now() + TRANSFER_SLICE_MS;
    let offset = Math.min(transfer.offsetBytes, total);
    try {
      for (;;) {
        const length = Math.min(pieceBytes, total - offset);
        let body: ReadableStream<Uint8Array>;
        if (header && length > 0) {
          const span = sealedFileSpan(header, total, offset, offset + length - 1);
          const sealed = await store.getObjectRange(artifact.blobKey, span.offset, span.length);
          if (!sealed.ok) throw new Transient(`the store did not answer: ${sealed.err.message}`);
          body = streamOf(
            trimmed(
              openFileChunks(
                chunksOf(sealed.val.body),
                header,
                opened.key,
                span.firstChunk,
                span.chunkCount
              ),
              span.skip,
              length
            )
          );
        } else {
          // An empty file: one piece with nothing in it puts it in place.
          body = streamOf(nothing());
        }
        const sent =
          destination.kind === 'copy'
            ? await sendCopyPiece(deps, destination, offset, total, body)
            : await deps.sendPiece(destination, transfer.ownerSubject, offset, total, body, kept);
        if (!sent.ok) {
          if (sent.status === 413) {
            await fail(
              destination.kind === 'fileshare'
                ? 'It is larger than the share may take.'
                : `The ${NOUN[destination.kind]} has no room for it.`,
              sent.message
            );
            return;
          }
          if (sent.status === 401) {
            await transfers.progress(transferId, offset);
            await pause('Sign in again, then resume it.', sent.message);
            return;
          }
          if (sent.status >= 500 || sent.status === 409) throw new Transient(sent.message);
          await fail(sent.message, `the destination refused it (${sent.status})`);
          return;
        }
        // Where the destination says the file is, whether or not this piece was the one it wanted.
        offset = sent.val.offset;
        if (sent.val.done) {
          await transfers.progress(transferId, total);
          const done = await transfers.transition(transferId, ['queued', 'running'], 'done', null);
          if (done) {
            logger.info('"{file}" of {actor} is in {place}, {bytes} bytes', {
              ...about,
              place: placeOf(destination),
              bytes: total,
            });
            await tell(done, `"${transfer.filename}" is in ${placeOf(destination)}.`);
            if (destination.kind === 'drive' && destination.projectId && sent.val.item) {
              await arrived(done, destination.projectId, destination.driveId, sent.val.item);
            }
          }
          return;
        }
        // Paused or cancelled meanwhile: stop here; the destination keeps what arrived.
        if (!(await transfers.progress(transferId, offset))) return;
        if (deps.now() >= deadline) break;
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!(error instanceof Transient)) {
        await fail('The stored file could not be read.', detail);
        return;
      }
      await transfers.progress(transferId, offset);
      if (event.attempts >= LAST_ATTEMPT) {
        await pause(
          `The ${NOUN[destination.kind]} could not be reached. Resume it to try again.`,
          detail
        );
        return;
      }
      throw error;
    }

    if (!(await deps.enqueueNext(transferId))) {
      await pause('It could not be queued to carry on. Resume it to try again.', 'enqueue failed');
    }
  };
}
