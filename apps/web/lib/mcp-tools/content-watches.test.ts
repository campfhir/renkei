/**
 * A source's state is the source's, against a real database (skipped
 * without DATABASE_URL): whoever has it sees the same cursor and status,
 * so a person who adds a source another already indexed does not start a
 * full re-read, and a source whose first reader's grant died is healthy
 * again for everyone the moment another person's connection reads it.
 */

import { randomUUID } from 'node:crypto';
import { closeDataStore, getDataStore } from '@renkei/db';
import { upsertWatch } from './content-watches';

const maybe = process.env.DATABASE_URL ? describe : describe.skip;

maybe('a source shared by its people', () => {
  const suiteId = randomUUID().slice(0, 8);
  const scopeKey = `ENG-${suiteId}`;
  const departed = `departed-user-${suiteId}`;
  const bob = `bob-${suiteId}`;
  const cursor = '2026-08-01T00:00:00.000Z';

  /** One person's watch on the scope, and the source's state as their row has it. */
  const stateFor = async (subject: string) => {
    const watches = getDataStore().contentWatches;
    const watch = await watches.findForSubject(subject, 'jira', scopeKey);
    if (!watch) throw new Error(`no watch for ${subject}`);
    return { watch, state: await watches.getSyncState(watch.id) };
  };

  beforeAll(async () => {
    // A source reached the way the poller leaves one whose only reader
    // left: watched by a since-departed subject, a round recorded
    // mid-history, then nobody able to read it.
    const watches = getDataStore().contentWatches;
    await watches.watch(
      { subject: departed, accountId: 'dead-account' },
      { provider: 'jira', scopeType: 'project', scopeKey, scopeLabel: 'Engineering' }
    );
    const { watch } = await stateFor(departed);
    await watches.recordRound(watch.id, { cursor, items: 3, syncStatus: 'idle' });
    await watches.recordReaderFailure(watch.id);
    await watches.recordSyncFailure(watch.id, 'No connection could read this source.');
  });

  afterAll(async () => {
    await closeDataStore();
  });

  it('a person adding it starts from where the source stands, not from scratch', async () => {
    const result = await upsertWatch(
      { subject: bob, accountId: 'bob-account' },
      'jira',
      'project',
      scopeKey,
      'Engineering'
    );
    expect(result).toEqual({ ok: true, created: true });

    const { state } = await stateFor(bob);
    expect(state).toMatchObject({ cursor, totalItems: 3, syncStatus: 'error' });
  });

  it('their connection is tried before the one that failed', async () => {
    const due = await getDataStore().contentWatches.listDue(new Date(Date.now() + 60_000), 1000);
    const source = due.find((each) => each.scopeKey === scopeKey);
    expect(source?.readers.map((reader) => reader.accountId)).toEqual([
      'bob-account',
      'dead-account',
    ]);
    expect(source?.cursor).toBe(cursor);
  });

  it('a round read with it clears the failure for everyone who has the source', async () => {
    const { watch } = await stateFor(bob);
    await getDataStore().contentWatches.recordRound(watch.id, {
      cursor: '2026-08-02T00:00:00.000Z',
      items: 1,
      syncStatus: 'idle',
    });

    for (const subject of [bob, departed]) {
      expect((await stateFor(subject)).state).toMatchObject({
        cursor: '2026-08-02T00:00:00.000Z',
        totalItems: 4,
        syncStatus: 'idle',
        lastError: null,
      });
    }
  });
});
