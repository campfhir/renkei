import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';
import type { UploadRecord } from './types';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FUTURE = new Date(Date.UTC(2099, 0, 1));
const PAST = new Date(Date.UTC(2001, 0, 1));
const CREATED = new Date(Date.UTC(2026, 0, 1));

const UPLOAD = { open: uid(1), expired: uid(2), done: uid(3), bobs: uid(4), gone: uid(5) };

function upload(id: string, owner: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    owner_subject: owner,
    artifact_id: uid(100 + Number(id.slice(-2))),
    chat_id: null,
    space_id: null,
    mode: null,
    key_kind: 'artifact',
    blob_key: `chat/test/${id}`,
    filename: 'scan.tiff',
    content_type: 'image/tiff',
    // why: past what a 32-bit column holds: a file of several terabytes.
    size_bytes: '3298534883328',
    part_bytes: 67108864,
    part_count: 49152,
    header: 'cmVuYzNi',
    status: 'open',
    expires_at: FUTURE,
    created_at: CREATED,
    completed_at: null,
    ...extra,
  };
}

const fixture = {
  uploads: [
    upload(UPLOAD.open, 'ann'),
    upload(UPLOAD.expired, 'ann', { expires_at: PAST }),
    upload(UPLOAD.done, 'ann', { status: 'completed', completed_at: CREATED }),
    upload(UPLOAD.bobs, 'bob', {
      chat_id: uid(50),
      space_id: uid(60),
      mode: 'on_demand',
      key_kind: 'chat',
      expires_at: new Date(Date.UTC(2002, 0, 1)),
    }),
    upload(UPLOAD.gone, 'bob', { status: 'abandoned', expires_at: PAST }),
  ],
  upload_parts: [
    { upload_id: UPLOAD.open, part_index: 7 },
    { upload_id: UPLOAD.open, part_index: 0 },
    { upload_id: UPLOAD.open, part_index: 49151 },
    { upload_id: UPLOAD.bobs, part_index: 1 },
  ],
};

/** why: completed_at is the completion's now(), so only whether it is set is compared. */
const settled = (record: UploadRecord | null) =>
  record ? { ...record, completedAt: record.completedAt !== null } : null;

export const uploadScenarios: Scenario<DataStore>[] = [
  {
    method: 'uploads.get',
    name: 'whole record, a size past 32 bits as a number; missing',
    fixture,
    run: async (store) => [
      await store.uploads.get(UPLOAD.open),
      await store.uploads.get(UPLOAD.bobs),
      await store.uploads.get(UPLOAD.done),
      await store.uploads.get(uid(99)),
    ],
  },
  {
    method: 'uploads.start',
    name: 'open with no parts; a reused id refused',
    run: async (store) => {
      const input = {
        id: UPLOAD.open,
        ownerSubject: 'ann',
        artifactId: uid(101),
        chatId: uid(50),
        spaceId: null,
        mode: null,
        keyKind: 'chat',
        blobKey: 'chat/test/a',
        filename: 'notes.txt',
        contentType: 'text/plain',
        sizeBytes: 5,
        partBytes: 8388608,
        partCount: 1,
        header: 'cmVuYzNi',
        expiresAt: FUTURE,
      };
      await store.uploads.start(input);
      const started = await store.uploads.get(UPLOAD.open);
      const again = await store.uploads.start(input).then(
        () => 'accepted',
        (error: { code?: string }) => error.code
      );
      return {
        started: started ? { ...started, createdAt: null } : null,
        parts: await store.uploads.parts(UPLOAD.open),
        again,
      };
    },
  },
  {
    method: 'uploads.recordPart',
    name: 'noted once however often it is said; not on a settled or missing upload',
    fixture,
    run: async (store) => [
      await store.uploads.recordPart(UPLOAD.open, 3),
      await store.uploads.recordPart(UPLOAD.open, 3),
      await store.uploads.recordPart(UPLOAD.open, 7),
      await store.uploads.parts(UPLOAD.open),
      await store.uploads.recordPart(UPLOAD.done, 0),
      await store.uploads.recordPart(UPLOAD.gone, 0),
      await store.uploads.recordPart(uid(99), 0),
      await store.uploads.parts(UPLOAD.done),
      await store.uploads.parts(UPLOAD.bobs),
    ],
  },
  {
    method: 'uploads.parts',
    name: 'ascending, one upload’s only; none for an unknown upload',
    fixture,
    run: async (store) => [
      await store.uploads.parts(UPLOAD.open),
      await store.uploads.parts(UPLOAD.bobs),
      await store.uploads.parts(UPLOAD.expired),
      await store.uploads.parts(uid(99)),
    ],
  },
  {
    method: 'uploads.complete',
    name: 'open turns completed once and its parts go; settled and missing refused',
    fixture,
    run: async (store) => [
      settled(await store.uploads.complete(UPLOAD.open)),
      settled(await store.uploads.complete(UPLOAD.open)),
      settled(await store.uploads.complete(UPLOAD.done)),
      settled(await store.uploads.complete(UPLOAD.gone)),
      settled(await store.uploads.complete(uid(99))),
      settled(await store.uploads.get(UPLOAD.open)),
      await store.uploads.parts(UPLOAD.open),
      // invariant: another upload's parts stay.
      await store.uploads.parts(UPLOAD.bobs),
    ],
  },
  {
    method: 'uploads.abandon',
    name: 'open turns abandoned once and its parts go; settled and missing refused',
    fixture,
    run: async (store) => [
      settled(await store.uploads.abandon(UPLOAD.bobs)),
      settled(await store.uploads.abandon(UPLOAD.bobs)),
      settled(await store.uploads.abandon(UPLOAD.done)),
      settled(await store.uploads.abandon(uid(99))),
      await store.uploads.parts(UPLOAD.bobs),
      await store.uploads.parts(UPLOAD.open),
      // invariant: an abandoned upload is not completed afterwards.
      settled(await store.uploads.complete(UPLOAD.bobs)),
    ],
  },
  {
    method: 'uploads.listExpired',
    name: 'open and past expiry, earliest first, up to the limit; live and settled left out',
    fixture,
    run: async (store) => {
      const ids = async (limit: number) =>
        (await store.uploads.listExpired(limit)).map((record) => record.id);
      const all = await ids(10);
      const one = await ids(1);
      await store.uploads.abandon(UPLOAD.expired);
      return { all, one, afterAbandon: await ids(10) };
    },
  },
  {
    method: 'uploads.reservedBytes',
    name: 'the declared sizes of a person’s open uploads; settled ones and other people’s hold none',
    fixture,
    run: async (store) => {
      const before = await store.uploads.reservedBytes('ann');
      await store.uploads.abandon(UPLOAD.expired);
      return {
        before,
        afterAbandon: await store.uploads.reservedBytes('ann'),
        bob: await store.uploads.reservedBytes('bob'),
        nobody: await store.uploads.reservedBytes('carol'),
      };
    },
  },
];
