/**
 * The idle sweep: an unfinished transfer nothing has moved for a week is
 * cancelled with why, and the worker is told so it clears what was left;
 * a fresh one, and one that already ended, are left alone.
 */

const enqueue = jest.fn(async () => ({ ok: true }));
jest.mock('@renkei/queue', () => ({
  webhookEventsQueue: () => ({ producer: { enqueue } }),
}));
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('@/lib/chat/artifact-access', () => ({ resolveArtifactAccess: jest.fn() }));

import { createMemoryDataStore, registerDataStore, resetDataStore, toJson } from '@renkei/db';
import { cancelIdleTransfers, TRANSFER_IDLE_MS } from './transfers';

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
