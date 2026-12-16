import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import type { FileTransferRecord } from './types';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (day: number) => new Date(Date.UTC(2026, 0, day));

const TRANSFER = { queued: uid(1), running: uid(2), paused: uid(3), done: uid(4), bobs: uid(5) };

function transfer(id: string, owner: string, created: Date, extra: Record<string, unknown> = {}) {
  return {
    id,
    owner_subject: owner,
    artifact_id: uid(100 + Number(id.slice(-2))),
    destination_kind: 'workspace',
    destination: { spaceId: uid(60), path: 'data/scan.tiff' },
    filename: 'scan.tiff',
    // why: past what a 32-bit column holds: a file of several terabytes.
    size_bytes: '3298534883328',
    offset_bytes: '0',
    status: 'queued',
    reason: null,
    created_at: created,
    updated_at: created,
    finished_at: null,
    ...extra,
  };
}

const fixture = {
  file_transfers: [
    transfer(TRANSFER.queued, 'ann', at(1)),
    transfer(TRANSFER.running, 'ann', at(3), { status: 'running', offset_bytes: '4294967296' }),
    // why: the same moment as the running one, so the id breaks the tie.
    transfer(TRANSFER.paused, 'ann', at(3), {
      status: 'paused',
      offset_bytes: '8388608',
      reason: 'Sign in again to carry on.',
    }),
    transfer(TRANSFER.done, 'ann', at(2), {
      status: 'done',
      offset_bytes: '3298534883328',
      finished_at: at(4),
    }),
    transfer(TRANSFER.bobs, 'bob', at(5)),
  ],
};

/**
 * why: the update and the finish are stamped now(), so only whether the finish
 * is set is compared.
 */
const settled = (record: FileTransferRecord | null) =>
  record ? { ...record, updatedAt: null, finishedAt: record.finishedAt !== null } : null;

export const fileTransferScenarios: Scenario<DataStore>[] = [
  {
    method: 'fileTransfers.create',
    name: 'queued at nothing sent; a reused id refused',
    run: async (store) => {
      const input = {
        id: TRANSFER.queued,
        ownerSubject: 'ann',
        artifactId: uid(101),
        destinationKind: 'workspace',
        destination: { spaceId: uid(60), path: 'notes.txt' },
        filename: 'notes.txt',
        sizeBytes: 5,
      };
      await store.fileTransfers.create(input);
      const created = await store.fileTransfers.get(TRANSFER.queued);
      const again = await store.fileTransfers.create(input).then(
        () => 'accepted',
        (error: { code?: string }) => error.code
      );
      return { created: created ? { ...created, createdAt: null, updatedAt: null } : null, again };
    },
  },
  {
    method: 'fileTransfers.get',
    name: 'whole record, sizes past 32 bits as numbers; missing',
    fixture,
    run: async (store) => [
      await store.fileTransfers.get(TRANSFER.running),
      await store.fileTransfers.get(TRANSFER.paused),
      await store.fileTransfers.get(TRANSFER.done),
      await store.fileTransfers.get(uid(99)),
    ],
  },
  {
    method: 'fileTransfers.listByOwner',
    name: 'one person’s, newest first, ties by id, up to the limit',
    fixture,
    run: async (store) => ({
      all: (await store.fileTransfers.listByOwner('ann', 10)).map((t) => t.id),
      two: (await store.fileTransfers.listByOwner('ann', 2)).map((t) => t.id),
      bob: (await store.fileTransfers.listByOwner('bob', 10)).map((t) => t.id),
      nobody: await store.fileTransfers.listByOwner('cy', 10),
    }),
  },
  {
    method: 'fileTransfers.listIdle',
    name: 'unfinished and untouched since a moment, the longest idle first, ties by id',
    fixture,
    run: async (store) => ({
      // example: queued (day 1), then running and paused (both day 3); done and
      // day 5 are out.
      idle: (await store.fileTransfers.listIdle(at(4), 10)).map((t) => t.id),
      one: (await store.fileTransfers.listIdle(at(4), 1)).map((t) => t.id),
      everyone: (await store.fileTransfers.listIdle(at(9), 10)).map((t) => t.id),
      none: await store.fileTransfers.listIdle(at(1), 10),
    }),
  },
  {
    method: 'fileTransfers.progress',
    name: 'a queued or running one moves on and runs; any other is left and says so',
    fixture,
    run: async (store) => ({
      queued: await store.fileTransfers.progress(TRANSFER.queued, 8388608),
      running: await store.fileTransfers.progress(TRANSFER.running, 8589934592),
      paused: await store.fileTransfers.progress(TRANSFER.paused, 16777216),
      done: await store.fileTransfers.progress(TRANSFER.done, 1),
      missing: await store.fileTransfers.progress(uid(99), 1),
      after: [
        settled(await store.fileTransfers.get(TRANSFER.queued)),
        settled(await store.fileTransfers.get(TRANSFER.running)),
        settled(await store.fileTransfers.get(TRANSFER.paused)),
        settled(await store.fileTransfers.get(TRANSFER.done)),
      ],
    }),
  },
  {
    method: 'fileTransfers.setDestination',
    name: 'where it is going is replaced whole; one that is not there says so',
    fixture,
    run: async (store) => ({
      set: await store.fileTransfers.setDestination(TRANSFER.running, {
        driveId: 'd1',
        session: 'sealed',
      }),
      missing: await store.fileTransfers.setDestination(uid(99), {}),
      after: settled(await store.fileTransfers.get(TRANSFER.running)),
    }),
  },
  {
    method: 'fileTransfers.transition',
    name: 'from a named state only; an end is stamped, a resume clears the reason',
    fixture,
    run: async (store) => ({
      paused: settled(
        await store.fileTransfers.transition(
          TRANSFER.running,
          ['queued', 'running'],
          'paused',
          'Paused.'
        )
      ),
      resumed: settled(
        await store.fileTransfers.transition(TRANSFER.paused, ['paused'], 'queued', null)
      ),
      finished: settled(
        await store.fileTransfers.transition(TRANSFER.queued, ['queued', 'running'], 'done', null)
      ),
      cancelled: settled(
        await store.fileTransfers.transition(
          TRANSFER.bobs,
          ['queued', 'running', 'paused'],
          'cancelled',
          null
        )
      ),
      alreadyDone: await store.fileTransfers.transition(
        TRANSFER.done,
        ['queued', 'running', 'paused'],
        'cancelled',
        null
      ),
      fromNothing: await store.fileTransfers.transition(TRANSFER.bobs, [], 'failed', 'No.'),
      missing: await store.fileTransfers.transition(uid(99), ['queued'], 'failed', 'No.'),
    }),
  },
];
