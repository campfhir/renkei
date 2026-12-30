/**
 * Who is shown a file the index proposed: its owner and those it is
 * shared with, asked of the file as it is now.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { createFileAccessVerifier } from './artifact-knowledge';

useTestDataStore();

const SUBJECTS: Record<string, string> = { 'ann@x.test': 'ann', 'bob@x.test': 'bob' };
const verifier = createFileAccessVerifier(async (email) => SUBJECTS[email] ?? null);

async function upload(ownerSubject: string): Promise<string> {
  const id = randomUUID();
  await getDataStore().artifacts.create({
    id,
    ownerSubject,
    chatId: null,
    messageId: null,
    origin: 'upload',
    keyKind: 'artifact',
    keyRef: null,
    blobKey: `blob/${id}`,
    filename: 'Plan.docx',
    contentType: 'text/plain',
    sizeBytes: 12,
    extractedText: null,
    extractStatus: 'none',
    digestStatus: 'none',
  });
  return id;
}

const ref = (refId: string) => ({ provider: 'artifact', refId });

async function shown(email: string, ids: string[]): Promise<string[]> {
  const result = await verifier.verifyAccess(email, ids.map(ref));
  if (!result.ok) throw new Error('the verifier failed');
  return result.val.map((allowed) => allowed.refId);
}

describe('createFileAccessVerifier', () => {
  it('shows a person their own files and not someone else’s', async () => {
    const mine = await upload('ann');
    const theirs = await upload('bob');
    expect(await shown('ann@x.test', [mine, theirs])).toEqual([mine]);
  });

  it('shows a file shared with the person, until the share ends', async () => {
    const file = await upload('bob');
    await getDataStore().resourceGrants.upsert({
      resourceKind: 'artifact',
      resourceId: file,
      ownerSubject: 'bob',
      granteeSubject: 'ann',
      role: 'viewer',
      expiresAt: null,
    });
    expect(await shown('ann@x.test', [file])).toEqual([file]);

    await getDataStore().resourceGrants.removeGrantee('artifact', file, 'ann');
    expect(await shown('ann@x.test', [file])).toEqual([]);
  });

  it('denies a file that is gone, one handed to someone else, and a ref that is no file’s', async () => {
    const gone = await upload('ann');
    await getDataStore().artifacts.delete(gone);
    const handed = await upload('ann');
    await getDataStore().artifacts.transferOwnership(handed, 'bob');
    expect(await shown('ann@x.test', [gone, handed, 'not-a-file'])).toEqual([]);
  });

  it('shows nothing to someone the app has no record of', async () => {
    const file = await upload('ann');
    expect(await shown('nobody@x.test', [file])).toEqual([]);
  });
});
