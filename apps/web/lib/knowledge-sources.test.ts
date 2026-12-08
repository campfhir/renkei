/**
 * What a person's sources let their search find: every provider is named,
 * so a provider they have nothing of proposes nothing.
 */

jest.mock('@renkei/knowledge', () => ({ deleteChunksByMetadata: jest.fn() }));
jest.mock('@renkei/queue', () => ({ embeddingJobsQueue: jest.fn() }));

import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { disableWatch, upsertWatch } from '@/lib/mcp-tools/content-watches';
import { memberScopesFor, memberScopesOf } from './knowledge-sources';

beforeEach(() => registerDataStore(createMemoryDataStore()));
afterEach(() => resetDataStore());

describe('memberScopesOf', () => {
  it('names all three providers, each with the key its items carry and the sources held', () => {
    expect(
      memberScopesOf([
        { provider: 'jira', scopeKey: 'ENG' },
        { provider: 'jira', scopeKey: 'OPS' },
        { provider: 'sharepoint', scopeKey: 'drive-1' },
      ])
    ).toEqual([
      { provider: 'jira', key: 'projectKey', values: ['ENG', 'OPS'] },
      { provider: 'confluence', key: 'spaceId', values: [] },
      { provider: 'sharepoint', key: 'scopeKey', values: ['drive-1'] },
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
});
