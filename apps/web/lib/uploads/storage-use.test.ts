/**
 * What a person stores against the allowance: the files they own and
 * what their open uploads have declared, never anyone else's, beside the
 * organization's allowance.
 */

const getOrgSettings = jest.fn();
jest.mock('@renkei/settings', () => ({
  DEFAULT_ORG_SETTINGS: { storageQuotaBytes: 107_374_182_400 },
  getOrgSettings: () => getOrgSettings(),
}));

import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { fits } from './storage-allowance';
import { storageUse } from './storage-use';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const GB = 1024 ** 3;

async function file(owner: string, n: number, sizeBytes: number) {
  await createdStore().artifacts.create({
    id: uid(n),
    ownerSubject: owner,
    chatId: null,
    messageId: null,
    origin: 'upload',
    keyKind: 'artifact',
    keyRef: null,
    blobKey: `blob/${n}`,
    filename: `file-${n}.bin`,
    contentType: 'application/octet-stream',
    sizeBytes,
    extractedText: null,
    extractStatus: 'too_large',
    digestStatus: 'none',
  });
}

async function upload(owner: string, n: number, sizeBytes: number) {
  await createdStore().uploads.start({
    id: uid(n),
    ownerSubject: owner,
    artifactId: uid(n + 500),
    chatId: null,
    projectId: null,
    mode: null,
    keyKind: 'artifact',
    blobKey: `blob/${n}`,
    filename: `upload-${n}.bin`,
    contentType: 'application/octet-stream',
    sizeBytes,
    partBytes: 64 * 1024 * 1024,
    partCount: Math.ceil(sizeBytes / (64 * 1024 * 1024)),
    header: 'cmVuYzNi',
    expiresAt: new Date(Date.now() + 60_000),
  });
}

let store: ReturnType<typeof createMemoryDataStore>;
const createdStore = () => store;

beforeEach(() => {
  store = createMemoryDataStore();
  registerDataStore(store);
  getOrgSettings.mockResolvedValue({ ok: true, val: { storageQuotaBytes: 100 * GB } });
});
afterEach(() => resetDataStore());

it('counts the person’s files and their uploads on the way, and nobody else’s', async () => {
  await file('ann', 1, 60 * GB);
  await file('bob', 2, 90 * GB);
  await upload('ann', 3, 10 * GB);
  await upload('bob', 4, 5 * GB);

  const use = await storageUse('ann');

  expect(use).toEqual({ usedBytes: 60 * GB, reservedBytes: 10 * GB, quotaBytes: 100 * GB });
  expect(fits(use, 30 * GB)).toBe(true);
  expect(fits(use, 31 * GB)).toBe(false);
});

it('deleting a file, and giving an upload up, makes room at once', async () => {
  await file('ann', 1, 60 * GB);
  await upload('ann', 3, 30 * GB);
  expect(fits(await storageUse('ann'), 20 * GB)).toBe(false);

  await store.uploads.abandon(uid(3));
  expect(fits(await storageUse('ann'), 20 * GB)).toBe(true);

  await store.artifacts.delete(uid(1));
  expect((await storageUse('ann')).usedBytes).toBe(0);
});

it('falls back to the default allowance when the settings cannot be read', async () => {
  getOrgSettings.mockResolvedValue({ ok: false });
  expect((await storageUse('ann')).quotaBytes).toBe(100 * GB);
});
