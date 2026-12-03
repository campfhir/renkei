/**
 * The filetransfers/move handler: a stored file on its way into a code
 * workspace's checkout or onto a network share, in the background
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
 * partial file beside the target): a piece that starts elsewhere comes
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
import type { EventHandler } from '../handlers';
import { insertChatNote } from './chat-note';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

const COMPONENT = 'filetransfers/move';

/** One piece handed to the checkout: read, opened and sent as a stream. */
export const TRANSFER_PIECE_BYTES = 32 * 1_048_576;
/** How long one delivery works before it queues the next: well inside the queue's lease. */
export const TRANSFER_SLICE_MS = 4 * 60_000;
/** Deliveries a slice that keeps failing gets before the transfer pauses (the queue's own limit). */
const LAST_ATTEMPT = 5;

/** Where a transfer goes: a code project's checkout, or a folder's file on a share. */
export type TransferDestination =
  | {
      kind: 'workspace';
      projectId: string;
      workspaceId: string;
      path: string;
      /** The chat to tell when it ends, if a chat asked for it. */
      chatId: string | null;
    }
  | { kind: 'fileshare'; shareId: string; path: string; chatId: string | null };

function destinationOf(transfer: FileTransferRecord): TransferDestination | null {
  const { projectId, workspaceId, shareId, path, chatId } = transfer.destination;
  const chat = isString(chatId) ? chatId : null;
  if (!isString(path)) return null;
  if (transfer.destinationKind === 'workspace' && isString(projectId) && isString(workspaceId)) {
    return { kind: 'workspace', projectId, workspaceId, path, chatId: chat };
  }
  if (transfer.destinationKind === 'fileshare' && isString(shareId)) {
    return { kind: 'fileshare', shareId, path, chatId: chat };
  }
  return null;
}

/** The place in a sentence: "the workspace at data/scan.tiff", "the share at /in/scan.tiff". */
function placeOf(destination: TransferDestination): string {
  return `the ${destination.kind === 'workspace' ? 'workspace' : 'share'} at ${destination.path}`;
}

export type OpenedKey = { ok: true; key: Buffer } | { ok: false; lapsed: boolean };

export type PieceAnswer =
  { ok: true; val: WireUploadPart } | { ok: false; status: number; message: string };

/** What the handler reaches outside itself for; tests pass their own. */
export interface FileTransferDeps {
  blobStore(): Promise<BlobStore | null>;
  openKey(artifact: ArtifactRecord, subject: string): Promise<OpenedKey>;
  /** `subject` is whose transfer it is: a share is written with their own credential. */
  sendPiece(
    destination: TransferDestination,
    subject: string,
    offset: number,
    total: number,
    body: ReadableStream<Uint8Array>
  ): Promise<PieceAnswer>;
  /** Drops what the destination holds of a file that will not be finished. */
  discard(destination: TransferDestination, subject: string): Promise<void>;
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
  let ref: { kind: 'artifact' | 'chat' | 'chat_project'; resourceId: string };
  let owner: string | null;
  if (artifact.keyKind === 'chat' && artifact.keyRef) {
    ref = { kind: 'chat', resourceId: artifact.keyRef };
    owner = (await store.chats.get(artifact.keyRef))?.ownerSubject ?? null;
  } else if (artifact.keyKind === 'chat_project' && artifact.keyRef) {
    ref = { kind: 'chat_project', resourceId: artifact.keyRef };
    owner = (await store.chatProjects.get(artifact.keyRef))?.ownerSubject ?? null;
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

const defaults: FileTransferDeps = {
  async blobStore() {
    const store = await resolveTenantBlobStore();
    return store.ok ? store.val : null;
  },
  openKey,
  async sendPiece(destination, subject, offset, total, body) {
    if (destination.kind === 'fileshare') {
      const sent = await fsWritePart({ shareId: destination.shareId, subject }, destination.path, {
        offset,
        total,
        body,
      });
      return sent.ok ? sent : { ok: false, ...shareFailure(sent.err) };
    }
    const sent = await sbWorkspaceUploadPart(
      { subject: `code-project:${destination.projectId}` },
      { id: destination.workspaceId, path: destination.path, offset, total, body }
    );
    return sent.ok ? sent : { ok: false, ...clientFailure(sent.err) };
  },
  async discard(destination, subject) {
    if (destination.kind === 'fileshare') {
      await fsDiscardPart({ shareId: destination.shareId, subject }, destination.path);
      return;
    }
    await sbWorkspaceUploadCancel(
      { subject: `code-project:${destination.projectId}` },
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
      if (left) await deps.discard(left, transfer.ownerSubject).catch(() => undefined);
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
          'It is stored in an older form; add it to the project from the chat instead.',
          'not sealed in chunks'
        );
        return;
      }
    }

    const deadline = deps.now() + TRANSFER_SLICE_MS;
    let offset = Math.min(transfer.offsetBytes, total);
    try {
      for (;;) {
        const length = Math.min(TRANSFER_PIECE_BYTES, total - offset);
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
        const sent = await deps.sendPiece(destination, transfer.ownerSubject, offset, total, body);
        if (!sent.ok) {
          if (sent.status === 413) {
            await fail(
              destination.kind === 'workspace'
                ? 'The workspace has no room for it.'
                : 'It is larger than the share may take.',
              sent.message
            );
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
          `The ${destination.kind === 'workspace' ? 'workspace' : 'share'} could not be reached. Resume it to try again.`,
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
