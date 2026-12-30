import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-16${String(n).padStart(10, '0')}`;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

function watch(n: number, subject: string, provider: string, scopeKey: string, extra = {}) {
  return {
    id: id(n),
    subject,
    account_id: `acct-${subject}`,
    provider,
    scope_type: provider === 'jira' ? 'project' : 'space',
    scope_key: scopeKey,
    created_at: at(n),
    ...extra,
  };
}

const fixture = {
  content_watches: [
    watch(1, 'ann', 'jira', 'OPS', {
      scope_label: 'Operations',
      last_synced_at: at(30),
      last_run_items: 4,
      total_items: 120,
      sync_status: 'idle',
      cursor: '2026-01-01T00:30:00Z',
    }),
    watch(2, 'ann', 'confluence', 'ENG', { enabled: false, last_error: 'gone' }),
    watch(3, 'ann', 'jira', 'ENG'),
    watch(4, 'ann', 'jira', 'FIN'),
    watch(5, 'bob', 'jira', 'OPS'),
  ],
};

const space = (scopeKey: string) => ({
  provider: 'confluence',
  scopeType: 'space',
  scopeKey,
});

/** Watches as the scenario compares them: without the generated id and timestamps. */
async function rows(store: DataStore, subject: string) {
  const watches = await store.contentWatches.list(subject, 'confluence');
  return watches.map(({ id: _id, ...watch }) => watch);
}

export const contentWatchScenarios: Scenario<DataStore>[] = [
  {
    method: 'contentWatches.listForSubject',
    name: 'own watches by scope key, ties by provider',
    fixture,
    run: async (store) => [
      await store.contentWatches.listForSubject('ann'),
      await store.contentWatches.listForSubject('nobody'),
    ],
  },
  {
    method: 'contentWatches.findForSubject',
    name: 'own watch by provider and scope key',
    fixture,
    run: async (store) => [
      await store.contentWatches.findForSubject('ann', 'jira', 'OPS'),
      await store.contentWatches.findForSubject('bob', 'jira', 'ENG'),
      await store.contentWatches.findForSubject('ann', 'confluence', 'OPS'),
    ],
  },
  {
    method: 'contentWatches.resetForRebuild',
    name: 'cursor and tallies cleared, syncing again, on every row of the source; other sources untouched',
    fixture,
    run: async (store) => [
      await store.contentWatches.resetForRebuild(id(1)),
      await store.contentWatches.resetForRebuild(id(9)),
      await store.contentWatches.findForSubject('ann', 'jira', 'OPS'),
      await store.contentWatches.findForSubject('bob', 'jira', 'OPS'),
      await store.contentWatches.findForSubject('ann', 'jira', 'ENG'),
    ],
  },
  {
    method: 'contentWatches.list',
    name: 'own watches on one provider, by scope key then type',
    fixture,
    run: async (store) => [
      await rows(store, 'ann'),
      await rows(store, 'bob'),
      await store.contentWatches.list('ann', 'jira'),
      await rows(store, 'nobody'),
    ],
  },
  {
    method: 'contentWatches.watch',
    name: 're-enables an existing watch; a new one takes the source’s state from a sibling',
    fixture,
    run: async (store) => {
      const reEnabled = await store.contentWatches.watch(
        { subject: 'ann', accountId: 'acct-2' },
        { ...space('OPS'), scopeLabel: 'Ops' }
      );
      const again = await store.contentWatches.watch(
        { subject: 'ann', accountId: 'acct-2' },
        { ...space('OPS'), scopeLabel: 'Ops' }
      );
      const fresh = await store.contentWatches.watch(
        { subject: 'cy', accountId: 'acct-c' },
        { ...space('ENG'), scopeLabel: null }
      );
      // A project someone else has read: the newcomer starts where it stands.
      const joined = await store.contentWatches.watch(
        { subject: 'cy', accountId: 'acct-c' },
        { provider: 'jira', scopeType: 'project', scopeKey: 'FIN', scopeLabel: 'Finance' }
      );
      const brandNew = await store.contentWatches.watch(
        { subject: 'cy', accountId: 'acct-c' },
        { ...space('NEW'), scopeLabel: 'New' }
      );
      // A drive says what kind it is; watching it again without one keeps it.
      const drive = { provider: 'sharepoint', scopeType: 'drive', scopeKey: 'drive-cy' };
      await store.contentWatches.watch(
        { subject: 'cy', accountId: 'acct-c' },
        { ...drive, scopeLabel: 'OneDrive', driveType: 'business' }
      );
      await store.contentWatches.watch(
        { subject: 'cy', accountId: 'acct-c' },
        { ...drive, scopeLabel: 'OneDrive' }
      );
      return {
        reEnabled,
        again,
        fresh,
        joined,
        brandNew,
        ann: await rows(store, 'ann'),
        cy: await rows(store, 'cy'),
        cyJira: (await store.contentWatches.list('cy', 'jira')).map(
          ({ id: _id, ...watch }) => watch
        ),
        cyDrives: (await store.contentWatches.list('cy', 'sharepoint')).map(
          ({ scopeKey, scopeLabel, driveType }) => ({ scopeKey, scopeLabel, driveType })
        ),
      };
    },
  },
  {
    method: 'contentWatches.disable',
    name: 'the subject’s enabled watch only',
    fixture,
    run: async (store) => [
      await store.contentWatches.disable('ann', space('ENG')),
      await store.contentWatches.disable('ann', space('ENG')),
      await store.contentWatches.disable('ann', space('OPS')),
      await rows(store, 'ann'),
      await rows(store, 'bob'),
    ],
  },
  {
    method: 'contentWatches.remove',
    name: 'the subject’s watch goes, enabled or not, and says how many are left on the scope',
    fixture,
    run: async (store) => {
      const ops = { provider: 'jira', scopeType: 'project', scopeKey: 'OPS' };
      return [
        await store.contentWatches.remove('ann', ops),
        await store.contentWatches.remove('ann', ops),
        await store.contentWatches.remove('bob', ops),
        // A stopped watch goes too.
        await store.contentWatches.remove('ann', space('ENG')),
        await store.contentWatches.remove('ann', space('NOPE')),
        (await store.contentWatches.listForSubject('ann')).map((watch) => watch.scopeKey),
        await store.contentWatches.listForSubject('bob'),
      ];
    },
  },
  {
    method: 'contentWatches.objectCounts',
    name: 'distinct objects and pending jobs of the named sources, one provider; the queued scope where each provider puts it',
    fixture: {
      knowledge_chunks: [
        { provider: 'confluence', refId: 'page-1#0001', metadata: { spaceId: 'ENG' } },
        { provider: 'confluence', refId: 'page-1#0002', metadata: { spaceId: 'ENG' } },
        { provider: 'confluence', refId: 'page-2', metadata: { spaceId: 'ENG' } },
        { provider: 'confluence', refId: 'page-3', metadata: { spaceId: 'OPS' } },
        { provider: 'confluence', refId: 'page-4', metadata: {} },
        { provider: 'sharepoint', refId: 'drive-1/item-1', metadata: { scopeKey: 'drive-1' } },
      ].map((chunk, n) => ({
        id: id(n + 1),
        provider: chunk.provider,
        ref_id: chunk.refId,
        content: 'enc',
        embedding: '[1,0,0]',
        metadata: chunk.metadata,
      })),
      embedding_jobs: [
        { provider: 'confluence', status: 'pending', metadata: { spaceId: 'OPS' } },
        { provider: 'confluence', status: 'pending', metadata: { spaceId: 'OPS' } },
        { provider: 'confluence', status: 'done', metadata: { spaceId: 'ENG' } },
        { provider: 'jira', status: 'pending', metadata: { spaceId: 'ENG' } },
        { provider: 'jira', status: 'pending', metadata: { projectKey: 'ENG' } },
        { provider: 'confluence', status: 'pending' },
        // A drive's job names its source at the top of the payload.
        { provider: 'sharepoint', status: 'pending', scopeKey: 'drive-1' },
      ].map(({ status, ...payload }, n) => ({
        id: id(20 + n),
        source: 'knowledge',
        type: 'embed',
        status,
        payload,
      })),
    },
    run: async (store) => [
      await store.contentWatches.objectCounts('confluence', ['ENG', 'OPS', 'NONE']),
      // Only the sources asked about are counted.
      await store.contentWatches.objectCounts('confluence', ['OPS']),
      await store.contentWatches.objectCounts('sharepoint', ['drive-1']),
      await store.contentWatches.objectCounts('jira', ['ENG', 'ENG']),
      await store.contentWatches.objectCounts('jira', []),
    ],
  },
  {
    method: 'contentWatches.getSyncState',
    name: 'cursor and tallies by id; unknown ids miss',
    fixture,
    run: async (store) => [
      await store.contentWatches.getSyncState(id(1)),
      await store.contentWatches.getSyncState(id(2)),
      await store.contentWatches.getSyncState(id(99)),
    ],
  },
  {
    method: 'contentWatches.recordRound',
    name: 'cursor, run count added to the total, status, failure cleared, on every row of the source',
    fixture,
    run: async (store) => {
      await store.contentWatches.recordRound(id(1), {
        cursor: '2026-01-02T00:00:00Z',
        items: 3,
        syncStatus: 'idle',
      });
      await store.contentWatches.recordRound(id(2), {
        cursor: 'next-page',
        items: 0,
        syncStatus: 'syncing',
      });
      const view = async (n: number) => {
        const state = await store.contentWatches.getSyncState(id(n));
        return state ? { ...state, lastSyncedAt: state.lastSyncedAt !== null } : null;
      };
      return [await view(1), await view(2), await view(5), await view(3)];
    },
  },
  {
    method: 'contentWatches.restartCursor',
    name: 'cursor dropped and syncing, tallies kept, on every row of the source',
    fixture,
    run: async (store) => {
      await store.contentWatches.restartCursor(id(1));
      return [
        await store.contentWatches.getSyncState(id(1)),
        await store.contentWatches.getSyncState(id(5)),
        await store.contentWatches.getSyncState(id(3)),
      ];
    },
  },
  {
    method: 'contentWatches.listDue',
    name: 'one entry a source, never synced first then stalest, its readers in the order to try; limited; none due',
    fixture: {
      content_watches: [
        ...fixture.content_watches,
        watch(6, 'bob', 'sharepoint', 'drive-1', { last_synced_at: at(10), cursor: 'delta-1' }),
        watch(7, 'cy', 'jira', 'NEW', { scope_label: 'New' }),
        watch(8, 'cy', 'jira', 'LATE', { last_synced_at: at(50) }),
        // Three people on one project: a failed connection goes behind the
        // others, the longest-failed of two first, and a stopped watch reads nothing.
        watch(9, 'ann', 'jira', 'TEAM', { reader_failed_at: at(20), cursor: 'c-1' }),
        watch(10, 'bob', 'jira', 'TEAM', { reader_failed_at: at(5), cursor: 'c-1' }),
        watch(11, 'cy', 'jira', 'TEAM', { cursor: 'c-1', scope_label: 'Team' }),
        watch(12, 'dee', 'jira', 'TEAM', { enabled: false }),
        // Nobody has it switched on: not read at all.
        watch(13, 'dee', 'jira', 'OFF', { enabled: false }),
        // Read lately by one row: the row added since does not make it due.
        watch(14, 'dee', 'jira', 'LATE'),
      ],
    },
    run: async (store) => [
      await store.contentWatches.listDue(new Date(at(40)), 10),
      await store.contentWatches.listDue(new Date(at(40)), 3),
      (await store.contentWatches.listDue(new Date(at(0)), 10)).map((source) => source.scopeKey),
    ],
  },
  {
    method: 'contentWatches.recordReaderFailure',
    name: 'that watch goes behind the source’s other readers; an unknown id changes nothing',
    fixture,
    run: async (store) => {
      const readers = async () =>
        (await store.contentWatches.listDue(new Date(at(59)), 10))
          .filter((source) => source.scopeKey === 'OPS')
          .map((source) => source.readers);
      const before = await readers();
      await store.contentWatches.recordReaderFailure(id(1));
      await store.contentWatches.recordReaderFailure(id(99));
      const after = await readers();
      return [before, after];
    },
  },
  {
    method: 'contentWatches.recordSyncFailure',
    name: 'error status and message, synced now, on every row of the source; other sources untouched',
    fixture,
    run: async (store) => {
      await store.contentWatches.recordSyncFailure(id(3), 'token revoked');
      await store.contentWatches.recordSyncFailure(id(99), 'nobody');
      await store.contentWatches.recordSyncFailure(id(5), 'nobody could read it');
      const bob = await store.contentWatches.findForSubject('bob', 'jira', 'OPS');
      const ann = await store.contentWatches.findForSubject('ann', 'jira', 'OPS');
      if (ann?.lastError !== bob?.lastError) throw new Error('the source’s rows differ');
      return (await store.contentWatches.listForSubject('ann')).map((w) => ({
        id: w.id,
        syncStatus: w.syncStatus,
        lastError: w.lastError,
        synced: w.lastSyncedAt === null ? null : w.lastSyncedAt.getTime() > Date.UTC(2026, 1, 1),
      }));
    },
  },
];
