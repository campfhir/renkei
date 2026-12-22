/**
 * A person's briefing through GET /api/briefing and POST
 * /api/briefing/refresh, on a test database: what Home is told in each
 * state, that a refresh queues the one job, and that changing the times
 * moves when the next is due.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));

const SEAL = 'uenc1:test:';
jest.mock('@renkei/delegate-client', () => ({
  delegateClient: () => ({
    openForSubject: async (_subject: string, stored: string[]) => ({
      ok: true,
      val: stored.map((value) =>
        value.startsWith(SEAL)
          ? Buffer.from(value.slice(SEAL.length), 'base64').toString('utf8')
          : null
      ),
    }),
  }),
}));

const enqueued: unknown[] = [];
jest.mock('@renkei/queue', () => ({
  agentJobsQueue: () => ({
    producer: {
      enqueue: async (message: unknown) => {
        enqueued.push(message);
        return { ok: true };
      },
    },
  }),
}));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { GET } from './route';
import { POST } from './refresh/route';
import { PATCH } from '../preferences/route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

const seal = (value: unknown) => SEAL + Buffer.from(JSON.stringify(value)).toString('base64');
const DOCUMENT = {
  lead: { title: 'Reply to Grace about the budget', why: 'She needs it before noon.' },
  goodToKnow: ['Two work items moved to done.'],
};

let count = 0;
let subject = '';

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  enqueued.length = 0;
  invalidateSettingsCache();
  // A fresh person each test: the preference reader caches per subject.
  count += 1;
  subject = `briefed-${count}@example.com`;
  mockGetSession.mockResolvedValue({ subject, roles: [] });
});

afterEach(() => {
  invalidateSettingsCache();
});

const read = async () => {
  const response = await GET(new NextRequest('http://test.local/api/briefing'));
  expect(response.status).toBe(200);
  return response.json();
};
const refresh = () =>
  POST(new NextRequest('http://test.local/api/briefing/refresh', { method: 'POST' }));
const patch = (body: unknown) =>
  PATCH(
    new NextRequest('http://test.local/api/preferences', {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
  );

describe('GET /api/briefing', () => {
  it('is on with nothing to show before the first briefing', async () => {
    expect(await read()).toEqual({
      enabled: true,
      document: null,
      generatedAt: null,
      nextAt: null,
      timeZone: null,
      followsBrowser: true,
      activeHours: { from: 480, to: 1200 },
      refreshAt: null,
      updating: false,
      problem: null,
      // Nothing is on offer to connect until the organization sets something up.
      connect: false,
    });
  });

  it('shows the latest briefing, opened', async () => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    await briefings.save(subject, {
      content: seal(DOCUMENT),
      generatedAt: new Date('2026-12-09T12:30:00Z'),
    });

    const body = await read();
    expect(body.document.lead.title).toBe('Reply to Grace about the budget');
    expect(body.document.waitingOnYou).toEqual([]);
    expect(body.generatedAt).toBe('2026-12-09T12:30:00.000Z');
    expect(body.problem).toBeNull();
  });

  it('says one is being written, and stops believing it after twenty minutes', async () => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    await briefings.start(subject, new Date());
    expect((await read()).updating).toBe(true);

    await briefings.start(subject, new Date(Date.now() - 30 * 60_000));
    expect((await read()).updating).toBe(false);
  });

  it('keeps the old briefing on screen beside why there is no new one', async () => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    await briefings.save(subject, { content: seal(DOCUMENT), generatedAt: new Date() });
    await briefings.fail(subject, 'needs-sign-in');

    const body = await read();
    expect(body.problem).toBe('needs-sign-in');
    expect(body.document.lead.title).toBe('Reply to Grace about the budget');
  });

  it('is off, with nothing else, for someone who turned it off', async () => {
    await patch({ briefing: { enabled: false } });
    expect(await read()).toEqual({
      enabled: false,
      document: null,
      generatedAt: null,
      nextAt: null,
      timeZone: null,
      followsBrowser: true,
      activeHours: { from: 480, to: 1200 },
      refreshAt: null,
      updating: false,
      problem: null,
      connect: false,
    });
  });

  it('is off for everyone once the organization turns briefings off, whatever they chose', async () => {
    await setOrgSettings({ briefingEnabled: false });
    try {
      expect((await read()).enabled).toBe(false);
      expect((await refresh()).status).toBe(409);
      expect(enqueued).toEqual([]);
    } finally {
      await setOrgSettings({ briefingEnabled: true });
    }
  });

  it('refuses someone not signed in', async () => {
    mockGetSession.mockResolvedValue(null);
    const response = await GET(new NextRequest('http://test.local/api/briefing'));
    expect(response.status).toBe(401);
  });
});

describe('POST /api/briefing/refresh', () => {
  it('queues the briefing job for the person asking', async () => {
    const response = await refresh();
    expect(response.status).toBe(202);
    expect(enqueued).toEqual([
      {
        source: 'agents:briefing',
        type: 'briefing',
        payload: { subject },
        orderingKey: `briefing:${subject}`,
        coalesce: true,
      },
    ]);
  });

  it('queues nothing within the hour of the last briefing written, and says when it may', async () => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    const written = new Date(Date.now() - 20 * 60_000);
    await briefings.save(subject, { content: seal(DOCUMENT), generatedAt: written });

    expect((await read()).refreshAt).toBe(new Date(written.getTime() + 60 * 60_000).toISOString());
    const response = await refresh();
    expect(response.status).toBe(429);
    expect(enqueued).toEqual([]);
  });

  it('queues one again once the hour is up', async () => {
    const briefings = getDataStore().briefings;
    await briefings.schedule(subject, null);
    await briefings.save(subject, {
      content: seal(DOCUMENT),
      generatedAt: new Date(Date.now() - 61 * 60_000),
    });

    expect((await read()).refreshAt).toBeNull();
    expect((await refresh()).status).toBe(202);
    expect(enqueued).toHaveLength(1);
  });

  it('queues nothing for someone who turned it off', async () => {
    await patch({ briefing: { enabled: false } });
    const response = await refresh();
    expect(response.status).toBe(409);
    expect(enqueued).toEqual([]);
  });
});

describe('PATCH /api/preferences — briefing', () => {
  it('a change of times makes the next briefing due by them', async () => {
    const response = await patch({
      briefing: { morningAt: 6 * 60, afternoonAt: 18 * 60, weekdaysOnly: false, timeZone: 'UTC' },
    });
    expect(response.status).toBe(200);

    const next = (await getDataStore().briefings.get(subject))?.nextRunAt;
    expect(next).not.toBeNull();
    expect([6, 18]).toContain(next?.getUTCHours());
    expect(next?.getUTCMinutes()).toBe(0);
  });

  it('turning it off leaves nothing due, and on again makes one due', async () => {
    await patch({ briefing: { enabled: false } });
    expect((await getDataStore().briefings.get(subject))?.nextRunAt).toBeNull();

    await patch({ briefing: { enabled: true } });
    expect((await getDataStore().briefings.get(subject))?.nextRunAt).toBeInstanceOf(Date);
  });

  it('a time zone the person chooses moves the next briefing to its clock', async () => {
    await patch({ briefing: { morningAt: 360, afternoonAt: 360, timeZone: 'UTC' } });
    const response = await patch({ account: { timeZone: 'Asia/Tokyo' } });
    expect(response.status).toBe(200);

    // 06:00 in Tokyo, which keeps no daylight saving.
    const next = (await getDataStore().briefings.get(subject))?.nextRunAt;
    expect(next?.getUTCHours()).toBe(21);
    // The browser's report does not go before the choice.
    await patch({ briefing: { timeZone: 'America/New_York' } });
    expect(await read()).toMatchObject({ timeZone: 'Asia/Tokyo', followsBrowser: false });
  });

  it('refuses a time zone nobody has', async () => {
    const response = await patch({ briefing: { timeZone: 'Mars/Olympus' } });
    expect(response.status).toBe(400);
  });
});
