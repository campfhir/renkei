/**
 * What a watch says it has indexed, on a database of the test's own: the
 * count is the chunks whose metadata names the watch's scope KEY, by
 * object.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { listWatches, upsertWatch } from './content-watches';

describe('indexed counts on a watch', () => {
  useTestDataStore();

  const chunk = (refId: string, metadata: Record<string, unknown>) =>
    getDataStore().knowledgeChunks.upsert({
      provider: 'jira',
      refId,
      metadata,
      content: 'x',
      embedding: [0],
      keywords: null,
      search: { title: '', keywords: '', content: '', config: 'english' },
      sourceAt: null,
    });

  it('a Jira project named differently from its key shows its indexed issues', async () => {
    const owner = { subject: 'ada', accountId: 'ada-account' };
    await upsertWatch(owner, 'jira', 'project', 'ENG', 'Engineering');
    // Issues as the poller writes them: the name to read, the key to match.
    await chunk('ENG-1#0001', { project: 'Engineering', projectKey: 'ENG' });
    await chunk('ENG-1#0002', { project: 'Engineering', projectKey: 'ENG' });
    await chunk('ENG-2#0001', { project: 'Engineering', projectKey: 'ENG' });
    await chunk('OPS-9#0001', { project: 'Operations', projectKey: 'OPS' });

    const result = await listWatches(owner, 'jira');
    if (!result.ok) throw new Error(result.error);
    expect(result.watches.map((w) => [w.scopeKey, w.indexedObjects])).toEqual([['ENG', 2]]);
  });
});
