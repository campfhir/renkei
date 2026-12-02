jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import {
  createMemoryDataStore,
  registerDataStore,
  resetDataStore,
  type MemoryDataStore,
} from '@renkei/db';
import { awayCheck, resetAwayReportsForTests } from './away';
import { logger } from '../logger';

const DAY = 24 * 60 * 60_000;
const NOW = new Date('2026-12-01T12:00:00Z');
const info = jest.mocked(logger.info);

let store: MemoryDataStore;

/** A person who signed in long ago and last used that session `daysAgo` days back. */
async function lastSeen(subject: string, daysAgo: number): Promise<void> {
  const id = `session-${subject}-${daysAgo}`;
  await store.sessions.create({ id, subject, roles: [], expiresAt: new Date(NOW.getTime() + DAY) });
  await store.sessions.touch(id, new Date(NOW.getTime() - daysAgo * DAY));
}

beforeEach(() => {
  jest.clearAllMocks();
  resetAwayReportsForTests();
  store = createMemoryDataStore();
  registerDataStore(store);
});

afterEach(() => resetDataStore());

describe('who a sweep leaves alone', () => {
  it('leaves out someone whose last use is more than a week old, and nobody sooner', async () => {
    await lastSeen('gone', 8);
    await lastSeen('recent', 6);
    const away = await awayCheck(NOW);
    expect(away.isAway('gone')).toBe(true);
    expect(away.isAway('recent')).toBe(false);
  });

  it('goes by the newest of a person’s sessions', async () => {
    await lastSeen('ann', 30);
    await lastSeen('ann', 1);
    expect((await awayCheck(NOW)).isAway('ann')).toBe(false);
  });

  it('still tries someone with no session, and a grant nobody is named on', async () => {
    const away = await awayCheck(NOW);
    expect(away.isAway('signed-out')).toBe(false);
    expect(away.isAway(null)).toBe(false);
  });

  it('checks everyone when the sessions cannot be read', async () => {
    await lastSeen('gone', 8);
    jest.spyOn(store.sessions, 'lastUsedBySubject').mockRejectedValue(new Error('no database'));
    expect((await awayCheck(NOW)).isAway('gone')).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('says who was left out once, and again only when the list changes', async () => {
    await lastSeen('gone', 8);
    for (let pass = 0; pass < 3; pass += 1) {
      const away = await awayCheck(NOW);
      away.isAway('gone');
      away.report('some/sweep', 'their things were not checked');
    }
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][1]).toMatchObject({ count: 1, subjects: 'gone' });

    await lastSeen('also-gone', 9);
    const away = await awayCheck(NOW);
    away.isAway('gone');
    away.isAway('also-gone');
    away.report('some/sweep', 'their things were not checked');
    expect(info).toHaveBeenCalledTimes(2);
  });

  it('says nothing when nobody was left out', async () => {
    const away = await awayCheck(NOW);
    away.report('some/sweep', 'their things were not checked');
    expect(info).not.toHaveBeenCalled();
  });
});
