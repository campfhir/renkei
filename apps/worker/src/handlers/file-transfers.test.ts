/**
 * A stored file on its way into a workspace: each delivery moves pieces
 * from where the checkout says the file is, until it is whole or the
 * slice's time is up; a pause or a cancel stops it at the next piece; a
 * lapsed sign-in pauses it with why; and what cannot be put right ends
 * it with a reason and tells the chat that asked.
 */

jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createLocalBlobStore, type BlobStore } from '@renkei/blob-store';
import { sealFileStream } from '@renkei/crypto';
import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
} from '@renkei/db';
import {
  createFileTransferHandler,
  TRANSFER_PIECE_BYTES,
  TRANSFER_SLICE_MS,
  type FileTransferDeps,
  type PieceAnswer,
} from './file-transfers';
import type { ClaimedEvent } from '../queue';

const KEY = randomBytes(32);
const MIB = 1_048_576;

let store: MemoryDataStore;
let blobs: BlobStore;
let dir: string;

beforeEach(() => {
  store = createMemoryDataStore();
  registerDataStore(store);
  dir = mkdtempSync(path.join(tmpdir(), 'transfers-'));
  blobs = createLocalBlobStore({ provider: 'local', dir });
});
afterEach(() => {
  resetDataStore();
  rmSync(dir, { recursive: true, force: true });
});

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

/** A file in the store sealed as an upload seals it, and a transfer of it queued. */
async function staged(
  plain: Buffer,
  extra: { chatId?: string; share?: boolean } = {}
): Promise<{ transferId: string; artifactId: string }> {
  const artifactId = randomUUID();
  const blobKey = `chat/test/${artifactId}`;
  const put = await blobs.putObjectStream(
    blobKey,
    sealFileStream(once(plain), 'key-1', KEY),
    'application/octet-stream'
  );
  if (!put.ok) throw new Error(put.err.message);
  await store.artifacts.create({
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
  await store.fileTransfers.create({
    id: transferId,
    ownerSubject: 'ann',
    artifactId,
    destinationKind: extra.share ? 'fileshare' : 'workspace',
    destination: {
      ...(extra.share
        ? { shareId: 's1', path: '/in/scan.bin' }
        : { projectId: 'p1', workspaceId: 'w1', path: 'data/scan.bin' }),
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

function handler(overrides: Partial<FileTransferDeps>) {
  const queued: string[] = [];
  const notes: string[] = [];
  const discarded: string[] = [];
  const handle = createFileTransferHandler({
    blobStore: async () => blobs,
    openKey: async () => ({ ok: true, key: KEY }),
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
    const after = await store.fileTransfers.get(transferId);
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
    expect(await store.fileTransfers.get(transferId)).toMatchObject({
      status: 'running',
      offsetBytes: TRANSFER_PIECE_BYTES,
    });

    clock = 0;
    await handle(event(transferId));
    await handle(event(transferId));
    expect(target.state.held.equals(plain)).toBe(true);
    expect((await store.fileTransfers.get(transferId))?.status).toBe('done');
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
    expect((await store.fileTransfers.get(transferId))?.status).toBe('done');
  });

  it('puts an empty file in place with one empty piece', async () => {
    const { transferId } = await staged(Buffer.alloc(0));
    const target = checkout(0);
    const { handle } = handler({ sendPiece: target.sendPiece });
    await handle(event(transferId));
    expect(target.state.pieces).toBe(1);
    expect((await store.fileTransfers.get(transferId))?.status).toBe('done');
  });

  it('stops at the next piece once it is paused, and is skipped until resumed', async () => {
    const plain = randomBytes(2 * TRANSFER_PIECE_BYTES);
    const { transferId } = await staged(plain);
    const target = checkout(plain.byteLength);
    const { handle, queued } = handler({
      sendPiece: async (...piece) => {
        const answer = await target.sendPiece(...piece);
        await store.fileTransfers.transition(transferId, ['queued', 'running'], 'paused', null);
        return answer;
      },
    });

    await handle(event(transferId));
    expect(target.state.pieces).toBe(1);
    expect(queued).toEqual([]);
    expect(await handle(event(transferId))).toBe('skipped');
    expect((await store.fileTransfers.get(transferId))?.status).toBe('paused');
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

  it('removes what the checkout holds once it is cancelled', async () => {
    const { transferId } = await staged(randomBytes(10));
    await store.fileTransfers.transition(transferId, ['queued'], 'cancelled', null);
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
    expect(await store.fileTransfers.get(transferId)).toMatchObject({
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
    expect(await store.fileTransfers.get(transferId)).toMatchObject({
      status: 'failed',
      reason: 'The workspace has no room for it.',
    });
    expect(notes).toEqual([
      '"scan.bin" could not be copied to the workspace at data/scan.bin: The workspace has no room for it.',
    ]);
  });

  it('fails when the file was deleted', async () => {
    const { transferId, artifactId } = await staged(randomBytes(10));
    await store.artifacts.delete(artifactId);
    const { handle } = handler({ sendPiece: checkout(10).sendPiece });
    await handle(event(transferId));
    expect(await store.fileTransfers.get(transferId)).toMatchObject({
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
    expect((await store.fileTransfers.get(transferId))?.status).toBe('running');

    await handle(event(transferId, 5));
    expect(await store.fileTransfers.get(transferId)).toMatchObject({
      status: 'paused',
      reason: 'The workspace could not be reached. Resume it to try again.',
    });
  });
});
