/**
 * What a person's sources let their search find: every provider is named,
 * so a provider they have nothing of proposes nothing.
 */

jest.mock('@renkei/knowledge', () => ({
  FILE_KNOWLEDGE_PROVIDER: 'artifact',
  SHARE_KNOWLEDGE_PROVIDER: 'fileshare',
  deleteChunksByMetadata: jest.fn(),
}));
jest.mock('@renkei/queue', () => ({ embeddingJobsQueue: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { disableWatch, upsertWatch } from '@/lib/mcp-tools/content-watches';
import { memberScopesFor, memberScopesOf } from './knowledge-sources';

useTestDataStore();

describe('memberScopesOf', () => {
  it('names all three providers, each with the key its items carry and the sources held', () => {
    expect(
      memberScopesOf([
        { provider: 'jira', scopeKey: 'ENG' },
        { provider: 'jira', scopeKey: 'OPS' },
        { provider: 'sharepoint', scopeKey: 'drive-1' },
      ])
    ).toEqual([
      { provider: 'jira', values: ['ENG', 'OPS'] },
      { provider: 'confluence', values: [] },
      { provider: 'sharepoint', values: ['drive-1'] },
    ]);
  });

  it('someone with no sources is proposed nothing from any of the three', () => {
    expect(memberScopesOf([]).map((scope) => scope.values)).toEqual([[], [], []]);
  });
});

describe('memberScopesFor', () => {
  it('is the person’s own sources, stopped ones included, and nobody else’s', async () => {
    const me = { subject: 'subject-1', accountId: 'acct-1' };
    await upsertWatch(me, 'jira', 'project', 'ENG', 'Engineering');
    await upsertWatch(me, 'jira', 'project', 'OLD', 'Old');
    await disableWatch(me, 'jira', 'project', 'OLD');
    await upsertWatch(
      { subject: 'someone-else', accountId: 'acct-2' },
      'jira',
      'project',
      'OPS',
      'Ops'
    );

    const [jira] = await memberScopesFor('subject-1');
    expect([...jira.values].sort()).toEqual(['ENG', 'OLD']);
  });

  it('proposes a person their own files and the ones shared with them, and nobody any without a subject', async () => {
    const sharedFile = '7b0c1d6e-0000-4000-8000-000000000001';
    await getDataStore().resourceGrants.upsert({
      resourceKind: 'artifact',
      resourceId: sharedFile,
      ownerSubject: 'someone-else',
      granteeSubject: 'subject-1',
      role: 'viewer',
      expiresAt: null,
    });
    expect(await memberScopesFor('subject-1')).toContainEqual({
      provider: 'artifact',
      values: ['subject-1'],
      refIds: [sharedFile],
    });
    expect(await memberScopesFor('someone-else')).toContainEqual({
      provider: 'artifact',
      values: ['someone-else'],
      refIds: [],
    });
    expect(await memberScopesFor('')).toContainEqual({ provider: 'artifact', values: [] });
  });

  it('proposes a network share’s files to those connected to it, and to nobody else', async () => {
    const store = getDataStore();
    const share = {
      name: 'Team',
      protocol: 'smb',
      host: 'files.example.com',
      port: null,
      shareName: 'team',
      rootPath: '/',
      caseInsensitive: true,
      enabled: true,
      hostKeyFingerprint: null,
    };
    const connected = await store.fileShares.create(share);
    await store.fileShares.create({ ...share, name: 'Finance' });
    await store.fileShares.upsertConnection(connected, 'subject-1', {
      username: 'ann',
      toolAccess: 'read',
      allowDelete: false,
      encryptedCredentials: 'sealed',
    });
    expect(await memberScopesFor('subject-1')).toContainEqual({
      provider: 'fileshare',
      values: [connected],
    });
    expect(await memberScopesFor('someone-else')).toContainEqual({
      provider: 'fileshare',
      values: [],
    });
    expect(await memberScopesFor('')).toContainEqual({ provider: 'fileshare', values: [] });
  });
});
