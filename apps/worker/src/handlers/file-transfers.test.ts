/**
 * A stored file on its way into a workspace: each delivery moves pieces
 * from where the checkout says the file is, until it is whole or the
 * slice's time is up; a pause or a cancel stops it at the next piece; a
 * lapsed sign-in pauses it with why; and what cannot be put right ends
 * it with a reason and tells the chat that asked. A drive's upload
 * session is kept between deliveries, sealed; one Graph forgot starts
 * the file again.
 */

const graph = {
  open: jest.fn(),
  send: jest.fn(),
  cancel: jest.fn(async (_url: string) => undefined),
};
jest.mock('@renkei/connector-microsoft', () => ({
  UPLOAD_SESSION_PIECE_BYTES: 96 * 320 * 1024,
  graphOpenUploadSession: (...args: unknown[]) => graph.open(...args),
  graphSendSessionPiece: (...args: unknown[]) => graph.send(...args),
  graphCancelUploadSession: (url: string) => graph.cancel(url),
}));
jest.mock('./microsoft-access', () => ({
  resolveMicrosoftAccess: async (accountId: string) => ({ auth: `auth of ${accountId}` }),
}));

jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createLocalBlobStore, type BlobStore } from '@renkei/blob-store';
import { newSealedFileHeader, openFileStream, sealFileStream } from '@renkei/crypto';
import { useTestDataStore } from '@renkei/db/testing';
import {
  createFileTransferHandler,
  TRANSFER_PIECE_BYTES,
  TRANSFER_SLICE_MS,
  type FileTransferDeps,
  type PieceAnswer,
} from './file-transfers';
import type { ClaimedEvent } from '../queue';

const KEY = randomBytes(32);
/** The key a copy is sealed under: its new owner's, not the file's. */
const COPY_KEY = randomBytes(32);
const MIB = 1_048_576;

const db = useTestDataStore();
let blobs: BlobStore;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'transfers-'));
  blobs = createLocalBlobStore({ provider: 'local', dir });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

/** A file in the store sealed as an upload seals it, and a transfer of it queued. */
async function staged(
  plain: Buffer,
  extra: { chatId?: string; share?: boolean; drive?: boolean } = {}
): Promise<{ transferId: string; artifactId: string }> {
  const artifactId = randomUUID();
  const blobKey = `chat/test/${artifactId}`;
  const put = await blobs.putObjectStream(
    blobKey,
    sealFileStream(once(plain), 'key-1', KEY),
    'application/octet-stream'
  );
  if (!put.ok) throw new Error(put.err.message);
  await db.store.artifacts.create({
    id: artifactId,
    ownerSubject: 'ann',
    chatId: null,
    messageId: null,
    origin: 'upload',
    keyKind: 'artifact',
    keyRef: null,
    blobKey,
    filename: 'scan.bin',
    contentType: 'application/octet-stream',
    sizeBytes: plain.byteLength,
    extractedText: null,
    extractStatus: 'too_large',
    digestStatus: 'none',
  });
  const transferId = randomUUID();
  await db.store.fileTransfers.create({
    id: transferId,
    ownerSubject: 'ann',
    artifactId,
    destinationKind: extra.drive ? 'drive' : extra.share ? 'fileshare' : 'workspace',
    destination: {
      ...(extra.drive
        ? { accountId: 'acct-1', driveId: 'd1', parentItemId: 'folder-1', path: 'scan.bin' }
        : extra.share
          ? { shareId: 's1', path: '/in/scan.bin' }
          : { spaceId: 'p1', workspaceId: 'w1', path: 'data/scan.bin' }),
      ...(extra.chatId ? { chatId: extra.chatId } : {}),
    },
    filename: 'scan.bin',
    sizeBytes: plain.byteLength,
  });
  return { transferId, artifactId };
}

/** A checkout that keeps what arrives at its own offset, as the sandbox worker does. */
function checkout(total: number, held = Buffer.alloc(0)) {
  const state: { held: Buffer; pieces: number; refuse: PieceAnswer | null; sentTo: string } = {
    held,
    sentTo: '',
    pieces: 0,
    refuse: null,
  };
  const sendPiece: FileTransferDeps['sendPiece'] = async (
    destination,
    subject,
    offset,
    _total,
    body
  ) => {
    state.sentTo = `${destination.kind}:${destination.path} as ${subject}`;
    state.pieces += 1;
    if (state.refuse) {
      await body.cancel();
      return state.refuse;
    }
    if (offset !== state.held.byteLength) {
      await body.cancel();
      return { ok: true, val: { offset: state.held.byteLength, done: false, moved: true } };
    }
    const parts: Uint8Array[] = [state.held];
    for await (const part of body) parts.push(part);
    state.held = Buffer.concat(parts);
    return {
      ok: true,
      val: { offset: state.held.byteLength, done: state.held.byteLength === total, moved: false },
    };
  };
  return { state, sendPiece };
}

function event(transferId: string, attempts = 1): ClaimedEvent {
  return { id: 'e1', source: 'filetransfers', type: 'move', payload: { transferId }, attempts };
}

function handler(overrides: Partial<FileTransferDeps> = {}) {
  const queued: string[] = [];
  const notes: string[] = [];
  const discarded: string[] = [];
  const handle = createFileTransferHandler({
    blobStore: async () => blobs,
    openKey: async () => ({ ok: true, key: KEY }),
    openCopyKey: async () => ({ ok: true, key: COPY_KEY }),
    discard: async (destination, _subject) => {
      discarded.push(destination.path);
    },
    enqueueNext: async (id) => {
      queued.push(id);
      return true;
    },
    note: async (_chatId, text) => {
      notes.push(text);
    },
    now: () => 0,
    ...overrides,
  });
  return { handle, queued, notes, discarded };
}

describe('a transfer into a workspace', () => {
  it('moves the whole file in pieces and says it is done', async () => {
    const plain = randomBytes(TRANSFER_PIECE_BYTES + 3 * MIB + 17);
    const { transferId } = await staged(plain, { chatId: 'c1' });
    const target = checkout(plain.byteLength);
    const { handle, queued, notes } = handler({ sendPiece: target.sendPiece });

    await handle(event(transferId));

    expect(target.state.pieces).toBe(2);
    expect(target.state.held.equals(plain)).toBe(true);
    const after = await db.store.fileTransfers.get(transferId);
    expect(after).toMatchObject({ status: 'done', offsetBytes: plain.byteLength, reason: null });
    expect(after?.finishedAt).not.toBeNull();
    expect(queued).toEqual([]);
    expect(notes).toEqual(['"scan.bin" is in the workspace at data/scan.bin.']);
    expect(target.state.sentTo).toBe('workspace:data/scan.bin as ann');
  });

  it('stops when the slice is up, queues the next and carries on from there', async () => {
    const plain = randomBytes(2 * TRANSFER_PIECE_BYTES + 5);
    const { transferId } = await staged(plain);
    const target = checkout(plain.byteLength);
    let clock = 0;
    const { handle, queued } = handler({
      sendPiece: async (...piece) => {
        clock += TRANSFER_SLICE_MS;
        return target.sendPiece(...piece);
      },
      now: () => clock,
    });

    await handle(event(transferId));
    expect(target.state.pieces).toBe(1);
    expect(queued).toEqual([transferId]);
    expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
      status: 'running',
      offsetBytes: TRANSFER_PIECE_BYTES,
    });

    clock = 0;
    await handle(event(transferId));
    await handle(event(transferId));
    expect(target.state.held.equals(plain)).toBe(true);
    expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
  });

  it('carries on from where the checkout is, not where the row says', async () => {
    const plain = randomBytes(3 * MIB + 100);
    const { transferId } = await staged(plain);
    // The checkout already holds a part that ends inside a sealed chunk.
    const target = checkout(plain.byteLength, plain.subarray(0, MIB + 4321));
    const { handle } = handler({ sendPiece: target.sendPiece });

    await handle(event(transferId));

    expect(target.state.pieces).toBe(2);
    expect(target.state.held.equals(plain)).toBe(true);
    expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
  });

  it('puts an empty file in place with one empty piece', async () => {
    const { transferId } = await staged(Buffer.alloc(0));
    const target = checkout(0);
    const { handle } = handler({ sendPiece: target.sendPiece });
    await handle(event(transferId));
    expect(target.state.pieces).toBe(1);
    expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
  });

  it('stops at the next piece once it is paused, and is skipped until resumed', async () => {
    const plain = randomBytes(2 * TRANSFER_PIECE_BYTES);
    const { transferId } = await staged(plain);
    const target = checkout(plain.byteLength);
    const { handle, queued } = handler({
      sendPiece: async (...piece) => {
        const answer = await target.sendPiece(...piece);
        await db.store.fileTransfers.transition(transferId, ['queued', 'running'], 'paused', null);
        return answer;
      },
    });

    await handle(event(transferId));
    expect(target.state.pieces).toBe(1);
    expect(queued).toEqual([]);
    expect(await handle(event(transferId))).toBe('skipped');
    expect((await db.store.fileTransfers.get(transferId))?.status).toBe('paused');
  });

  it('copies to a share as the person whose transfer it is, and says where', async () => {
    const plain = randomBytes(3 * MIB + 9);
    const { transferId } = await staged(plain, { chatId: 'c1', share: true });
    const target = checkout(plain.byteLength);
    const { handle, notes } = handler({ sendPiece: target.sendPiece });
    await handle(event(transferId));
    expect(target.state.held.equals(plain)).toBe(true);
    expect(target.state.sentTo).toBe('fileshare:/in/scan.bin as ann');
    expect(notes).toEqual(['"scan.bin" is in the share at /in/scan.bin.']);
  });

  describe('into a drive folder', () => {
    const SESSION = 'https://up.example/session-1';
    /** Graph's side of a session: what it holds, and the pieces it was sent. */
    function session(total: number) {
      const ranges: string[] = [];
      const state = { held: Buffer.alloc(0), ranges };
      graph.send.mockImplementation(
        async (_url: string, piece: { offset: number; bytes: Uint8Array }) => {
          state.ranges.push(`${piece.offset}+${piece.bytes.byteLength}`);
          if (piece.offset !== state.held.byteLength) {
            return { kind: 'moved', offset: state.held.byteLength };
          }
          state.held = Buffer.concat([state.held, piece.bytes]);
          return state.held.byteLength === total
            ? { kind: 'done', item: { id: 'item-1' } }
            : { kind: 'taken', offset: state.held.byteLength };
        }
      );
      return state;
    }
    beforeEach(() => {
      graph.open.mockReset().mockResolvedValue({ ok: true, val: SESSION });
      graph.send.mockReset();
      graph.cancel.mockClear();
    });

    it('opens one upload, keeps its address sealed, and carries on in it next time', async () => {
      const piece = 96 * 320 * 1024;
      const plain = randomBytes(piece + 5 * MIB);
      const { transferId } = await staged(plain, { drive: true, chatId: 'c1' });
      const graphSide = session(plain.byteLength);
      let clock = 0;
      // The slice's time is up after its first piece.
      const { handle, notes } = handler({ now: () => (clock += TRANSFER_SLICE_MS) });

      await handle(event(transferId));
      const between = await db.store.fileTransfers.get(transferId);
      expect(between).toMatchObject({ status: 'running', offsetBytes: piece });
      expect(typeof between?.destination.session).toBe('string');
      expect(JSON.stringify(between?.destination)).not.toContain('up.example');

      await handle(event(transferId));
      expect(graph.open).toHaveBeenCalledTimes(1);
      expect(graph.open.mock.calls[0]).toEqual([
        'auth of acct-1',
        '/drives/d1/items/folder-1:/scan.bin:/createUploadSession',
        { item: { '@microsoft.graph.conflictBehavior': 'rename', name: 'scan.bin' } },
        { lane: 'background' },
      ]);
      expect(graph.send.mock.calls.every(([url]) => url === SESSION)).toBe(true);
      expect(graphSide.ranges).toEqual([`0+${piece}`, `${piece}+${5 * MIB}`]);
      expect(graphSide.held.equals(plain)).toBe(true);
      const after = await db.store.fileTransfers.get(transferId);
      expect(after).toMatchObject({ status: 'done', offsetBytes: plain.byteLength });
      expect(after?.destination.session).toBeUndefined();
      expect(notes).toEqual(['"scan.bin" is in the drive folder as scan.bin.']);
    });

    it('starts the file again in a new upload when Graph has forgotten the old one', async () => {
      const plain = randomBytes(2 * MIB);
      const { transferId } = await staged(plain, { drive: true });
      const { handle } = handler();
      graph.send.mockResolvedValueOnce({ kind: 'gone' });
      graph.send.mockResolvedValue({ kind: 'done', item: {} });
      await handle(event(transferId));
      expect(graph.open).toHaveBeenCalledTimes(2);
      expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
    });

    it('tells the project whose file it was that the file is in SharePoint now', async () => {
      const plain = randomBytes(MIB);
      const { transferId, artifactId } = await staged(plain, { drive: true });
      const start = (name: string) =>
        db.store.projects.create({
          ownerSubject: 'ann',
          name,
          goal: null,
          targetDate: null,
          members: [{ subject: 'ann', role: 'manager', note: null }],
          milestones: [],
        });
      const [projectId, other] = [await start('Portal'), await start('Move')];
      // Another project holds it too, so the library file stays (project-file-arrived.test.ts).
      await db.store.projects.addFile(projectId, artifactId, 'ann');
      await db.store.projects.addFile(other, artifactId, 'ann');
      const transfer = await db.store.fileTransfers.get(transferId);
      await db.store.fileTransfers.setDestination(transferId, {
        ...transfer?.destination,
        projectId,
      });
      graph.send.mockResolvedValue({
        kind: 'done',
        item: { id: 'item-9', name: 'scan.bin', size: plain.byteLength, webUrl: 'https://sp/scan' },
      });
      await handler().handle(event(transferId));

      expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
      expect(await db.store.projects.listFiles([projectId])).toEqual([]);
      expect(await db.store.projects.listSharePointFiles([projectId])).toMatchObject([
        { driveId: 'd1', itemId: 'item-9', filename: 'scan.bin', webUrl: 'https://sp/scan' },
      ]);
      expect(await db.store.artifacts.get(artifactId)).not.toBeNull();
    });

    it('a cancel ends the upload at Graph', async () => {
      const piece = 96 * 320 * 1024;
      const { transferId } = await staged(randomBytes(piece + 10), { drive: true });
      session(piece + 10);
      let clock = 0;
      const { handle } = handler({ now: () => (clock += TRANSFER_SLICE_MS) });
      await handle(event(transferId));
      await db.store.fileTransfers.transition(transferId, ['running'], 'cancelled', null);
      const real = createFileTransferHandler({
        blobStore: async () => blobs,
        openKey: async () => ({ ok: true, key: KEY }),
      });
      await real(event(transferId));
      expect(graph.cancel).toHaveBeenCalledWith(SESSION);
      expect((await db.store.fileTransfers.get(transferId))?.destination.session).toBeUndefined();
    });
  });

  describe('into a copy someone else owns', () => {
    /** A transfer of a staged file into an upload of bob's, in megabyte parts. */
    async function copying(plain: Buffer) {
      const { transferId, artifactId } = await staged(plain);
      const uploadId = randomUUID();
      const copyId = randomUUID();
      await db.store.uploads.start({
        id: uploadId,
        ownerSubject: 'bob',
        artifactId: copyId,
        chatId: null,
        spaceId: null,
        mode: null,
        keyKind: 'artifact',
        blobKey: `chat/test/${copyId}`,
        filename: 'scan (copy).bin',
        contentType: 'application/octet-stream',
        sizeBytes: plain.byteLength,
        partBytes: MIB,
        partCount: Math.ceil(plain.byteLength / MIB),
        header: newSealedFileHeader('key-2').bytes.toString('base64'),
        expiresAt: new Date(Date.now() + 60_000),
      });
      const copyTransfer = randomUUID();
      await db.store.fileTransfers.create({
        id: copyTransfer,
        ownerSubject: 'bob',
        artifactId,
        destinationKind: 'copy',
        destination: { uploadId, path: 'scan (copy).bin' },
        filename: 'scan (copy).bin',
        sizeBytes: plain.byteLength,
      });
      // The staged transfer of ann's is not the one under test.
      await db.store.fileTransfers.transition(transferId, ['queued'], 'cancelled', null);
      return { transferId: copyTransfer, uploadId, copyId };
    }

    async function opened(blobKey: string): Promise<Buffer> {
      const object = await blobs.getObject(blobKey);
      if (!object.ok) throw new Error(object.err.message);
      const parts: Uint8Array[] = [];
      for await (const part of openFileStream(once(object.val.bytes), 'key-2', COPY_KEY)) {
        parts.push(part);
      }
      return Buffer.concat(parts);
    }

    it('re-seals the file under the copy’s key, part by part, and makes it their artifact', async () => {
      const plain = randomBytes(2 * MIB + 77);
      const { transferId, uploadId, copyId } = await copying(plain);
      let clock = 0;
      // Each slice's time is up after its first part.
      const { handle } = handler({ now: () => (clock += TRANSFER_SLICE_MS) });

      await handle(event(transferId));
      expect(await db.store.uploads.parts(uploadId)).toEqual([0]);
      expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
        status: 'running',
        offsetBytes: MIB,
      });
      await handle(event(transferId));
      await handle(event(transferId));

      expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
      expect((await db.store.uploads.get(uploadId))?.status).toBe('completed');
      expect(await db.store.artifacts.get(copyId)).toMatchObject({
        ownerSubject: 'bob',
        filename: 'scan (copy).bin',
        keyKind: 'artifact',
        sizeBytes: plain.byteLength,
        extractStatus: 'too_large',
      });
      const copy = await db.store.artifacts.get(copyId);
      expect((await opened(copy?.blobKey ?? '')).equals(plain)).toBe(true);
    });

    it('carries on from the parts already recorded, whatever the row says', async () => {
      const plain = randomBytes(2 * MIB);
      const { transferId, uploadId } = await copying(plain);
      const { handle } = handler();
      await handle(event(transferId));
      expect((await db.store.fileTransfers.get(transferId))?.status).toBe('done');
      expect((await db.store.uploads.get(uploadId))?.status).toBe('completed');
    });

    it('pauses with why when the copier’s sign-in has lapsed', async () => {
      const { transferId, uploadId } = await copying(randomBytes(MIB + 1));
      const { handle } = handler({ openCopyKey: async () => ({ ok: false, lapsed: true }) });
      await handle(event(transferId));
      expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
        status: 'paused',
        reason: 'Sign in again, then resume it.',
      });
      expect(await db.store.uploads.parts(uploadId)).toEqual([]);
    });

    it('ends when the copy was given up meanwhile', async () => {
      const { transferId, uploadId } = await copying(randomBytes(MIB + 1));
      await db.store.uploads.abandon(uploadId);
      const { handle } = handler();
      await handle(event(transferId));
      expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
        status: 'failed',
        reason: 'The copy was given up.',
      });
    });
  });

  it('removes what the checkout holds once it is cancelled', async () => {
    const { transferId } = await staged(randomBytes(10));
    await db.store.fileTransfers.transition(transferId, ['queued'], 'cancelled', null);
    const target = checkout(10);
    const { handle, discarded } = handler({ sendPiece: target.sendPiece });
    await handle(event(transferId));
    expect(target.state.pieces).toBe(0);
    expect(discarded).toEqual(['data/scan.bin']);
  });

  it('pauses with why when the sign-in has lapsed', async () => {
    const { transferId } = await staged(randomBytes(10));
    const target = checkout(10);
    const { handle } = handler({
      sendPiece: target.sendPiece,
      openKey: async () => ({ ok: false, lapsed: true }),
    });
    await handle(event(transferId));
    expect(target.state.pieces).toBe(0);
    expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
      status: 'paused',
      reason: 'Sign in again, then resume it.',
    });
  });

  it('fails and tells the chat when the workspace has no room', async () => {
    const { transferId } = await staged(randomBytes(10), { chatId: 'c1' });
    const target = checkout(10);
    target.state.refuse = { ok: false, status: 413, message: 'quota' };
    const { handle, notes } = handler({ sendPiece: target.sendPiece });
    await handle(event(transferId));
    expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
      status: 'failed',
      reason: 'The workspace has no room for it.',
    });
    expect(notes).toEqual([
      '"scan.bin" could not be copied to the workspace at data/scan.bin: The workspace has no room for it.',
    ]);
  });

  it('fails when the file was deleted', async () => {
    const { transferId, artifactId } = await staged(randomBytes(10));
    await db.store.artifacts.delete(artifactId);
    const { handle } = handler({ sendPiece: checkout(10).sendPiece });
    await handle(event(transferId));
    expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
      status: 'failed',
      reason: 'The file was deleted.',
    });
  });

  it('leaves an unreachable workspace to the queue, and pauses on its last delivery', async () => {
    const { transferId } = await staged(randomBytes(10));
    const target = checkout(10);
    target.state.refuse = { ok: false, status: 502, message: 'restarting' };
    const { handle } = handler({ sendPiece: target.sendPiece });

    await expect(handle(event(transferId, 1))).rejects.toThrow('restarting');
    expect((await db.store.fileTransfers.get(transferId))?.status).toBe('running');

    await handle(event(transferId, 5));
    expect(await db.store.fileTransfers.get(transferId)).toMatchObject({
      status: 'paused',
      reason: 'The workspace could not be reached. Resume it to try again.',
    });
  });
});
