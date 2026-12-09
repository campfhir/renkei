/**
 * The briefing sweep on the memory store: who gets a row, whose briefing
 * is queued when it comes due, and who is left alone.
 */

import { randomUUID } from 'node:crypto';
import { createMemoryDataStore, getDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { BRIEFING_JOB_TYPE } from '@renkei/briefing';
import { recordLlmCall } from '@renkei/agents/runs';
import { isRecord, isString } from '@renkei/guards';
import { InMemoryQueue } from '@renkei/queue';
import { patchBriefingPrefs } from '@renkei/user-prefs';
import { createBriefingSweep } from './briefing-sweep';

// Wednesday 9 December 2026, 10:00 UTC; the organization's zone is UTC.
const NOW = Date.parse('2026-12-09T10:00:00Z');
const DAY = 24 * 60 * 60_000;

async function person(): Promise<string> {
  const subject = `briefing-${randomUUID().slice(0, 8)}`;
  await getDataStore().identities.upsert({
    subject,
    email: `${subject}@example.com`,
    displayName: 'Ada Lovelace',
    idpGroups: [],
  });
  return subject;
}

/** A session of theirs, last used `daysAgo` days before NOW. */
async function signedIn(subject: string, daysAgo: number): Promise<void> {
  const id = randomUUID();
  await getDataStore().sessions.create({
    id,
    subject,
    roles: [],
    expiresAt: new Date(NOW + 30 * DAY),
  });
  await getDataStore().sessions.touch(id, new Date(NOW - daysAgo * DAY));
}

async function queued(queue: InMemoryQueue): Promise<string[]> {
  const subjects: string[] = [];
  for (let job = await queue.consumer.claim(); job; job = await queue.consumer.claim()) {
    expect(job.type).toBe(BRIEFING_JOB_TYPE);
    if (isRecord(job.payload) && isString(job.payload.subject)) subjects.push(job.payload.subject);
  }
  return subjects.sort();
}

describe('briefing sweep', () => {
  beforeEach(() => registerDataStore(createMemoryDataStore()));
  afterEach(() => resetDataStore());

  it('gives everyone a row, due at the first of their times, and queues nothing yet', async () => {
    const subject = await person();
    const queue = new InMemoryQueue();
    await createBriefingSweep(queue.producer, () => NOW)();

    const row = await getDataStore().briefings.get(subject);
    // 13:00 is the next default time after 10:00.
    expect(row?.nextRunAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z');
    expect(await queued(queue)).toEqual([]);
  });

  it('gives someone who turned it off a row that is never due', async () => {
    const subject = await person();
    await patchBriefingPrefs(subject, { enabled: false });
    await createBriefingSweep(new InMemoryQueue().producer, () => NOW)();
    expect((await getDataStore().briefings.get(subject))?.nextRunAt).toBeNull();
  });

  it('queues a due briefing once and moves it on to the next time', async () => {
    const subject = await person();
    await signedIn(subject, 1);
    await getDataStore().briefings.schedule(subject, new Date(NOW - 60_000));
    const queue = new InMemoryQueue();
    const sweep = createBriefingSweep(queue.producer, () => NOW);
    await Promise.all([sweep(), sweep()]);

    expect(await queued(queue)).toEqual([subject]);
    const row = await getDataStore().briefings.get(subject);
    expect(row?.nextRunAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z');
  });

  it('leaves alone someone who has not been around for two weeks, and moves their row on', async () => {
    const subject = await person();
    await signedIn(subject, 20);
    await getDataStore().briefings.schedule(subject, new Date(NOW - 60_000));
    const queue = new InMemoryQueue();
    await createBriefingSweep(queue.producer, () => NOW)();

    expect(await queued(queue)).toEqual([]);
    const row = await getDataStore().briefings.get(subject);
    expect(row?.nextRunAt?.toISOString()).toBe('2026-12-09T13:00:00.000Z');
  });

  it('briefs someone who never signs in but whose agents run', async () => {
    const subject = await person();
    await recordLlmCall({
      subject,
      agentId: null,
      purpose: 'run',
      inputTokens: 100,
      outputTokens: 20,
      durationMs: 5,
    });
    await getDataStore().briefings.schedule(subject, new Date(Date.now() - 60_000));
    const queue = new InMemoryQueue();
    // The ledger stamps the real clock, so this one sweeps at the real now.
    await createBriefingSweep(queue.producer)();
    expect(await queued(queue)).toEqual([subject]);
  });

  it('does not count being briefed as being around', async () => {
    const subject = await person();
    await recordLlmCall({
      subject,
      agentId: null,
      purpose: 'briefing',
      inputTokens: 100,
      outputTokens: 20,
      durationMs: 5,
    });
    await getDataStore().briefings.schedule(subject, new Date(Date.now() - 60_000));
    const queue = new InMemoryQueue();
    await createBriefingSweep(queue.producer)();
    expect(await queued(queue)).toEqual([]);
  });

  it('queues nothing for someone who turned it off after it was scheduled', async () => {
    const subject = await person();
    await signedIn(subject, 1);
    await getDataStore().briefings.schedule(subject, new Date(NOW - 60_000));
    await patchBriefingPrefs(subject, { enabled: false });
    const queue = new InMemoryQueue();
    await createBriefingSweep(queue.producer, () => NOW)();

    expect(await queued(queue)).toEqual([]);
    expect((await getDataStore().briefings.get(subject))?.nextRunAt).toBeNull();
  });
});
