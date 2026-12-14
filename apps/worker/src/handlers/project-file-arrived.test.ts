/**
 * A project's file arriving in its SharePoint folder: the project points
 * at it there once SharePoint holds every byte, and the library file is
 * deleted unless something else still uses it.
 */

const deleteResourceKey = jest.fn(async (_ref: unknown) => ({ ok: true }));
jest.mock('@renkei/delegate-client', () => ({
  delegateClient: () => ({ deleteResourceKey }),
}));
jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createLocalBlobStore, type BlobStore } from '@renkei/blob-store';
import type { FileTransferRecord } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { projectFileArrived } from './project-file-arrived';

const db = useTestDataStore();
let blobs: BlobStore;
let dir: string;

beforeEach(() => {
  deleteResourceKey.mockClear();
  dir = mkdtempSync(path.join(tmpdir(), 'file-moves-'));
  blobs = createLocalBlobStore({ provider: 'local', dir });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const BYTES = Buffer.from('the brief');

async function project(name: string): Promise<string> {
  return db.store.projects.create({
    ownerSubject: 'ann',
    name,
    goal: null,
    targetDate: null,
    members: [{ subject: 'ann', role: 'manager', note: null }],
    milestones: [],
  });
}

/** A library file of Bob's on Ann's project, and the transfer Ann moved it with. */
async function moved(): Promise<{
  projectId: string;
  artifactId: string;
  blobKey: string;
  transfer: FileTransferRecord;
}> {
  const projectId = await project('Portal');
  const artifactId = randomUUID();
  const blobKey = `library/${artifactId}`;
  const put = await blobs.putObject(blobKey, BYTES, 'application/pdf');
  if (!put.ok) throw new Error(put.err.message);
  await db.store.artifacts.create({
    id: artifactId,
    ownerSubject: 'bob',
    chatId: null,
    messageId: null,
    origin: 'upload',
    keyKind: 'artifact',
    keyRef: null,
    blobKey,
    filename: 'brief.pdf',
    contentType: 'application/pdf',
    sizeBytes: BYTES.byteLength,
    extractedText: null,
    extractStatus: 'none',
    digestStatus: 'none',
  });
  await db.store.projects.addFile(projectId, artifactId, 'bob');
  const transferId = randomUUID();
  await db.store.fileTransfers.create({
    id: transferId,
    ownerSubject: 'ann',
    artifactId,
    destinationKind: 'drive',
    destination: { driveId: 'd1', parentItemId: 'folder-1', path: 'brief.pdf', projectId },
    filename: 'brief.pdf',
    sizeBytes: BYTES.byteLength,
  });
  const transfer = await db.store.fileTransfers.get(transferId);
  if (!transfer) throw new Error('the transfer was not kept');
  return { projectId, artifactId, blobKey, transfer };
}

const ITEM = {
  id: 'item-1',
  name: 'brief 1.pdf',
  size: BYTES.byteLength,
  webUrl: 'https://contoso.sharepoint.com/brief%201.pdf',
};

const holds = async (blobKey: string): Promise<boolean> => (await blobs.getObject(blobKey)).ok;

describe('a project’s file arriving in SharePoint', () => {
  it('is pointed at there, under who added it, and its library file is deleted', async () => {
    const { projectId, artifactId, blobKey, transfer } = await moved();
    await projectFileArrived({ projectId, driveId: 'd1', transfer, item: ITEM }, blobs);

    expect(await db.store.projects.listFiles([projectId])).toEqual([]);
    expect(await db.store.projects.listSharePointFiles([projectId])).toMatchObject([
      {
        driveId: 'd1',
        itemId: 'item-1',
        // The name SharePoint gave it: one of that name was there already.
        filename: 'brief 1.pdf',
        contentType: 'application/pdf',
        sizeBytes: BYTES.byteLength,
        webUrl: ITEM.webUrl,
        addedBy: 'bob',
      },
    ]);
    expect(await db.store.artifacts.get(artifactId)).toBeNull();
    expect(await holds(blobKey)).toBe(false);
    expect(deleteResourceKey).toHaveBeenCalledWith({ kind: 'artifact', resourceId: artifactId });
  });

  it('changes nothing when SharePoint does not hold the whole file', async () => {
    const { projectId, artifactId, blobKey, transfer } = await moved();
    for (const item of [{ ...ITEM, size: BYTES.byteLength - 1 }, { name: 'brief.pdf' }]) {
      await projectFileArrived({ projectId, driveId: 'd1', transfer, item }, blobs);
    }
    expect(await db.store.projects.listFiles([projectId])).toHaveLength(1);
    expect(await db.store.projects.listSharePointFiles([projectId])).toEqual([]);
    expect(await db.store.artifacts.get(artifactId)).not.toBeNull();
    expect(await holds(blobKey)).toBe(true);
  });

  it('keeps the library file another project still holds', async () => {
    const { projectId, artifactId, blobKey, transfer } = await moved();
    const other = await project('Move');
    await db.store.projects.addFile(other, artifactId, 'bob');
    await projectFileArrived({ projectId, driveId: 'd1', transfer, item: ITEM }, blobs);

    expect(await db.store.projects.listSharePointFiles([projectId])).toHaveLength(1);
    expect(await db.store.projects.listFiles([projectId])).toEqual([]);
    expect(await db.store.projects.listFiles([other])).toHaveLength(1);
    expect(await holds(blobKey)).toBe(true);
    expect(deleteResourceKey).not.toHaveBeenCalled();
  });

  it('leaves a file that was taken off the project meanwhile as it is', async () => {
    const { projectId, artifactId, blobKey, transfer } = await moved();
    await db.store.projects.removeFile(projectId, artifactId);
    await projectFileArrived({ projectId, driveId: 'd1', transfer, item: ITEM }, blobs);

    expect(await db.store.projects.listSharePointFiles([projectId])).toEqual([]);
    expect(await db.store.artifacts.get(artifactId)).not.toBeNull();
    expect(await holds(blobKey)).toBe(true);
  });
});
