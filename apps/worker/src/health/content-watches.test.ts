/**
 * A source is read once a round, with the connection of one of the people
 * who have it, and the next person's when that one cannot read it. The
 * vendor reads are stubbed; the watches are made the way the app makes
 * them, on the memory store.
 */

jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../log-actor', () => ({
  actorForAccount: jest.fn(async () => null),
  actorFields: () => ({}),
}));
jest.mock('@renkei/settings', () => ({
  getOrgSettings: jest.fn(async () => ({ ok: true, val: { contentPollMinutes: 5 } })),
}));
const resolveAtlassianAccess = jest.fn();
jest.mock('../handlers/atlassian-access', () => ({
  resolveAtlassianAccess: (...args: unknown[]) => resolveAtlassianAccess(...args),
}));
const runWatchSync = jest.fn();
jest.mock('../handlers/atlassian-watch', () => ({
  runWatchSync: (...args: unknown[]) => runWatchSync(...args),
}));
jest.mock('../handlers/microsoft-access', () => ({ resolveMicrosoftAccess: jest.fn() }));
jest.mock('../handlers/sharepoint-watch', () => ({ runDriveWatchSync: jest.fn() }));

import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
} from '@renkei/db';
import type { WatchRow } from '../handlers/atlassian-watch';
import { UNREADABLE_SOURCE, sweepContentWatches } from './content-watches';

const ENG = { provider: 'jira', scopeType: 'project', scopeKey: 'ENG', scopeLabel: 'Engineering' };

let store: MemoryDataStore;

/** A person takes the source up, as adding it on the Sources tab does. */
async function has(subject: string): Promise<void> {
  await store.contentWatches.watch({ subject, accountId: `acct-${subject}` }, ENG);
}

/** The accounts the source was read as, in order. */
const readAs = () => runWatchSync.mock.calls.map(([, row]: [unknown, WatchRow]) => row.account_id);

const stateOf = (subject: string) => store.contentWatches.findForSubject(subject, 'jira', 'ENG');

beforeEach(() => {
  store = createMemoryDataStore();
  registerDataStore(store);
  resolveAtlassianAccess.mockReset();
  resolveAtlassianAccess.mockImplementation(async (accountId: string) => {
    if (accountId === 'acct-gone') throw new Error('jira grant for acct-gone was revoked');
    return { cloudId: 'cloud-1', auth: {} };
  });
  runWatchSync.mockReset();
  // A read that works records its round, as the handler does.
  runWatchSync.mockImplementation(async (_access: unknown, row: WatchRow) => {
    await store.contentWatches.recordRound(row.id, {
      cursor: 'next',
      items: 2,
      syncStatus: 'idle',
    });
    return { items: 2, titles: ['ENG-1', 'ENG-2'], cursor: 'next' };
  });
});

afterEach(() => resetDataStore());

describe('sweepContentWatches', () => {
  it('reads a source once however many people have it, and each of them sees the read', async () => {
    await has('ann');
    await has('bob');

    await sweepContentWatches();

    expect(readAs()).toHaveLength(1);
    for (const subject of ['ann', 'bob']) {
      expect(await stateOf(subject)).toMatchObject({ syncStatus: 'idle', totalItems: 2 });
      expect((await stateOf(subject))?.lastSyncedAt).not.toBeNull();
    }
  });

  it('falls over to the next person’s connection in the same round, and nobody sees a failure', async () => {
    await has('gone');
    await has('bob');

    await sweepContentWatches();

    expect(readAs()).toEqual(['acct-bob']);
    expect(await stateOf('gone')).toMatchObject({ syncStatus: 'idle', lastError: null });
    expect(await stateOf('bob')).toMatchObject({ syncStatus: 'idle', lastError: null });
  });

  it('tries the connection that worked first from then on', async () => {
    await has('gone');
    await has('bob');
    await sweepContentWatches();

    const [source] = await store.contentWatches.listDue(new Date(Date.now() + 60_000), 10);
    expect(source.readers.map((reader) => reader.accountId)).toEqual(['acct-bob', 'acct-gone']);
  });

  it('a stopped watch is not read with', async () => {
    await has('ann');
    await has('bob');
    await store.contentWatches.disable('ann', ENG);

    await sweepContentWatches();

    expect(readAs()).toEqual(['acct-bob']);
  });

  it('puts the failure on the source only when nobody’s connection read it, naming no one', async () => {
    await has('gone');
    await has('bob');
    runWatchSync.mockRejectedValue(new Error('403 from Jira for acct-bob'));

    await sweepContentWatches();

    for (const subject of ['gone', 'bob']) {
      expect(await stateOf(subject)).toMatchObject({
        syncStatus: 'error',
        lastError: UNREADABLE_SOURCE,
      });
    }
    // Synced all the same: it waits out the interval rather than every pass.
    runWatchSync.mockClear();
    await sweepContentWatches();
    expect(runWatchSync).not.toHaveBeenCalled();
  });

  it('tries at most three connections on a source in one round', async () => {
    for (const subject of ['ann', 'bob', 'cy', 'dee']) await has(subject);
    runWatchSync.mockRejectedValue(new Error('Jira is down'));

    await sweepContentWatches();

    expect(readAs()).toHaveLength(3);
  });
});
