/**
 * Starting a copy to a share: only onto a share the person has connected,
 * to the folder under the file's own name, as a row the worker is told
 * of.
 *
 * The idle sweep: an unfinished transfer nothing has moved for a week is
 * cancelled with why, and the worker is told so it clears what was left;
 * a fresh one, and one that already ended, are left alone.
 *
 * A copy the person will own: an upload in their name that a transfer
 * fills, refused for the owner, and given up when it is cancelled.
 */

const enqueue = jest.fn(async () => ({ ok: true }));
jest.mock('@renkei/queue', () => ({
  webhookEventsQueue: () => ({ producer: { enqueue } }),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
const resolveArtifactAccess = jest.fn();
jest.mock('@/lib/chat/artifact-access', () => ({
  resolveArtifactAccess: (...args: unknown[]) => resolveArtifactAccess(...args),
}));
const listSharesWithConnection = jest.fn();
jest.mock('@renkei/connector-fileshares', () => ({
  childPath: (folder: string, name: string) => `${folder.replace(/\/+$/, '')}/${name}`,
  listSharesWithConnection: (...args: unknown[]) => listSharesWithConnection(...args),
}));

const startUpload = jest.fn();
const abandonUpload = jest.fn();
jest.mock('@/lib/uploads/uploads', () => ({
  startUpload: (...args: unknown[]) => startUpload(...args),
  abandonUpload: (...args: unknown[]) => abandonUpload(...args),
}));
jest.mock('@/lib/chat/attachments', () => ({ cleanFilename: (name: string) => name.trim() }));

import { createMemoryDataStore, registerDataStore, resetDataStore, toJson } from '@renkei/db';
import {
  actOnTransfer,
  cancelIdleTransfers,
  startCopyTransfer,
  startShareTransfer,
  TRANSFER_IDLE_MS,
} from './transfers';

const NOW = Date.UTC(2026, 5, 1);
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function row(id: string, status: string, touched: number) {
  return {
    id,
    owner_subject: 'ann',
    artifact_id: uid(100),
    destination_kind: 'workspace',
    destination: toJson({ projectId: 'p1', workspaceId: 'w1', path: 'data/scan.bin' }),
    filename: 'scan.bin',
    size_bytes: '1000',
    offset_bytes: '10',
    status,
    reason: null,
    created_at: new Date(touched),
    updated_at: new Date(touched),
    finished_at: null,
  };
}

afterEach(() => {
  resetDataStore();
  enqueue.mockClear();
  startUpload.mockReset();
  abandonUpload.mockClear();
});

it('cancels what has sat for a week and tells the worker; leaves the rest', async () => {
  const store = createMemoryDataStore();
  registerDataStore(store);
  const long = NOW - TRANSFER_IDLE_MS - 1;
  await store.seed({
    file_transfers: [
      row(uid(1), 'paused', long),
      row(uid(2), 'running', long),
      row(uid(3), 'paused', NOW - 60_000),
      row(uid(4), 'failed', long),
    ],
  });

  expect(await cancelIdleTransfers(NOW)).toBe(2);

  expect(await store.fileTransfers.get(uid(1))).toMatchObject({
    status: 'cancelled',
    reason: 'It made no progress for 7 days.',
  });
  expect((await store.fileTransfers.get(uid(2)))?.status).toBe('cancelled');
  expect((await store.fileTransfers.get(uid(3)))?.status).toBe('paused');
  expect((await store.fileTransfers.get(uid(4)))?.status).toBe('failed');
  expect(enqueue).toHaveBeenCalledTimes(2);
  expect(enqueue).toHaveBeenCalledWith(
    expect.objectContaining({ source: 'filetransfers', payload: { transferId: uid(1) } })
  );
});

describe('a copy to a share', () => {
  const ann = {
    subject: 'ann',
    user: 'Ann',
    email: 'ann@example.test',
    actor: 'Ann (ann@example.test)',
  };
  const shares = (connected: boolean) => ({
    ok: true,
    val: [
      { share: { id: 's1', name: 'Scans' }, connection: connected ? { username: 'ann' } : null },
    ],
  });
  const readable = () =>
    resolveArtifactAccess.mockResolvedValue({
      row: { id: uid(100), filename: 'scan.tiff', sizeBytes: 5_000_000_000 },
      cipher: { unavailable: false },
    });

  it('starts as a transfer to the folder under the file’s own name, and the worker is told', async () => {
    const store = createMemoryDataStore();
    registerDataStore(store);
    listSharesWithConnection.mockResolvedValue(shares(true));
    readable();

    const started = await startShareTransfer(ann, {
      artifactId: uid(100),
      shareId: 's1',
      folder: '/in',
    });

    expect(started).toMatchObject({
      ok: true,
      val: { filename: 'scan.tiff', status: 'queued', destination: '/in/scan.tiff on Scans' },
    });
    const [kept] = await store.fileTransfers.listByOwner('ann', 10);
    expect(kept).toMatchObject({
      destinationKind: 'fileshare',
      destination: { shareId: 's1', shareName: 'Scans', path: '/in/scan.tiff' },
      sizeBytes: 5_000_000_000,
    });
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'filetransfers', payload: { transferId: kept?.id } })
    );
  });

  it('is refused for a share the person has not connected, and nothing is kept', async () => {
    const store = createMemoryDataStore();
    registerDataStore(store);
    listSharesWithConnection.mockResolvedValue(shares(false));
    readable();

    const started = await startShareTransfer(ann, {
      artifactId: uid(100),
      shareId: 's1',
      folder: '/',
    });

    expect(started).toMatchObject({ ok: false, refusal: { status: 409, code: 'not-connected' } });
    expect(await store.fileTransfers.listByOwner('ann', 10)).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('a copy the person will own', () => {
  const bob = {
    subject: 'bob',
    user: 'Bob',
    email: 'bob@example.test',
    actor: 'Bob (bob@example.test)',
  };
  const shared = (role: string) =>
    resolveArtifactAccess.mockResolvedValue({
      role,
      row: {
        id: uid(100),
        filename: 'scan.tiff',
        contentType: 'image/tiff',
        sizeBytes: 5_000_000_000,
      },
      cipher: { unavailable: false },
    });

  it('starts an upload in their name and a transfer that fills it', async () => {
    const store = createMemoryDataStore();
    registerDataStore(store);
    shared('use');
    startUpload.mockResolvedValue({ ok: true, val: { id: uid(7) } });

    const started = await startCopyTransfer(bob, { artifactId: uid(100), filename: null });

    expect(startUpload).toHaveBeenCalledWith(
      { subject: 'bob' },
      {
        filename: 'scan (copy).tiff',
        contentType: 'image/tiff',
        sizeBytes: 5_000_000_000,
        keep: true,
      }
    );
    expect(started).toMatchObject({
      ok: true,
      val: { status: 'queued', destination: 'your artifacts as scan (copy).tiff' },
    });
    const [kept] = await store.fileTransfers.listByOwner('bob', 10);
    expect(kept).toMatchObject({
      destinationKind: 'copy',
      destination: { uploadId: uid(7), path: 'scan (copy).tiff' },
    });
  });

  it('is refused for the owner, and for a size the upload refuses, with nothing kept', async () => {
    const store = createMemoryDataStore();
    registerDataStore(store);
    shared('owner');
    expect(await startCopyTransfer(bob, { artifactId: uid(100), filename: null })).toMatchObject({
      ok: false,
      refusal: { code: 'self' },
    });
    expect(startUpload).not.toHaveBeenCalled();

    shared('use');
    const tooLarge = { ok: false, refusal: { status: 413, code: 'too-large', message: 'No.' } };
    startUpload.mockResolvedValue(tooLarge);
    expect(await startCopyTransfer(bob, { artifactId: uid(100), filename: 'x' })).toEqual(tooLarge);
    expect(await store.fileTransfers.listByOwner('bob', 10)).toEqual([]);
  });

  it('gives its upload up when it is cancelled', async () => {
    const store = createMemoryDataStore();
    registerDataStore(store);
    shared('use');
    startUpload.mockResolvedValue({ ok: true, val: { id: uid(7) } });
    const started = await startCopyTransfer(bob, { artifactId: uid(100), filename: 'mine.tiff' });
    if (!started.ok) throw new Error('not started');

    const cancelled = await actOnTransfer(bob, started.val.id, 'cancel');

    expect(cancelled).toMatchObject({ ok: true, val: { status: 'cancelled' } });
    expect(abandonUpload).toHaveBeenCalledWith({ subject: 'bob' }, uid(7));
  });
});
