jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { useTestDataStore } from '@renkei/db/testing';
import { dueForStop, sweepInactiveWebhooks } from './inactive-webhooks';

const DAY = 24 * 60 * 60_000;
const NOW = new Date('2026-12-01T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const db = useTestDataStore();

async function person(subject: string, seenDaysAgo: number): Promise<void> {
  await db.store.identities.upsert({
    subject,
    email: `${subject}@example.test`,
    displayName: null,
    idpGroups: [],
  });
  await db.store.identities.markSeen(subject, ago(seenDaysAgo));
}

describe('whose webhooks stop', () => {
  it('is someone last seen more than thirty days ago, and nobody sooner or never seen', () => {
    const seen = [
      { subject: 'gone', lastSeenAt: ago(31) },
      { subject: 'recent', lastSeenAt: ago(29) },
      { subject: 'unknown', lastSeenAt: null },
    ];
    expect(dueForStop(seen, new Set(), NOW)).toEqual(['gone']);
  });

  it('leaves out someone stopped already', () => {
    const seen = [{ subject: 'gone', lastSeenAt: ago(90) }];
    expect(dueForStop(seen, new Set(['gone']), NOW)).toEqual([]);
  });
});

describe('the sweep', () => {
  it('stops the long gone and leaves the rest', async () => {
    await person('gone', 45);
    await person('recent', 3);
    await sweepInactiveWebhooks(NOW);
    expect(await db.store.identities.webhooksStoppedSubjects()).toEqual(['gone']);
  });

  it('lets them start again at the next sign-in', async () => {
    await person('gone', 45);
    await sweepInactiveWebhooks(NOW);
    await db.store.identities.markSeen('gone', NOW);
    expect(await db.store.identities.webhooksStopped('gone')).toBe(false);
    await sweepInactiveWebhooks(NOW);
    expect(await db.store.identities.webhooksStopped('gone')).toBe(false);
  });
});
