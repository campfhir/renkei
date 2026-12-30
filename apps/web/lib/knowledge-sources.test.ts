/**
 * What a person's sources let their search find: every provider is named,
 * so a provider they have nothing of proposes nothing.
 */

jest.mock('@renkei/knowledge', () => ({
  FILE_KNOWLEDGE_PROVIDER: 'artifact',
  deleteChunksByMetadata: jest.fn(),
}));
jest.mock('@renkei/queue', () => ({ embeddingJobsQueue: jest.fn() }));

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

  it('proposes a person their own files, and nobody any without a subject', async () => {
    expect(await memberScopesFor('subject-1')).toContainEqual({
      provider: 'artifact',
      values: ['subject-1'],
    });
    expect(await memberScopesFor('')).toContainEqual({ provider: 'artifact', values: [] });
  });
});
