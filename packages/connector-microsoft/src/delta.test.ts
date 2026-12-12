/**
 * Delta rounds: initial URLs per resource kind, nextLink-following with
 * accumulation, the deltaLink handed back for the next round, and the
 * plain-text body preference sent on every page.
 */

import { initialDeltaUrl, runDeltaRound } from './delta';
import { GRAPH_BASE_URL } from './client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fakeAuth() {
  const send = jest.fn<Promise<Response>, [string, RequestInit?]>();
  return Object.assign(send, { grantKey: 'grant-1' });
}

/**
 * Graph calls go through the process-wide rate limiter (fetch.ts), whose
 * token buckets refill on the clock: past their burst, every page here
 * would wait real time. The file runs on Jest's fake timers instead, and
 * `settle` moves the fake clock from one timer to the next until a call is
 * done, so the limiter still paces the calls, only not in real time.
 */
beforeAll(() => {
  jest.useFakeTimers();
});
afterAll(() => {
  jest.useRealTimers();
});

async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  work.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    }
  );
  while (!done) await jest.advanceTimersToNextTimerAsync();
  return work;
}

let auth: ReturnType<typeof fakeAuth>;

beforeEach(() => {
  auth = fakeAuth();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('initialDeltaUrl', () => {
  it('names the inbox delta for mail', () => {
    expect(initialDeltaUrl('mail-inbox')).toBe("/me/mailFolders('inbox')/messages/delta");
  });

  it('bounds the calendar view with defaults of -30d .. +180d', () => {
    const url = initialDeltaUrl('calendar');
    expect(url.startsWith('/me/calendarView/delta?')).toBe(true);

    const query = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    const start = new Date(query.get('startDateTime')!).getTime();
    const end = new Date(query.get('endDateTime')!).getTime();
    const day = 24 * 60 * 60 * 1000;
    expect(Math.abs(start - (Date.now() - 30 * day))).toBeLessThan(60 * 1000);
    expect(Math.abs(end - (Date.now() + 180 * day))).toBeLessThan(60 * 1000);
  });

  it('uses an explicit calendar window when given one', () => {
    const url = initialDeltaUrl('calendar', {
      windowStart: new Date('2026-01-01T00:00:00Z'),
      windowEnd: new Date('2026-02-01T00:00:00Z'),
    });
    const query = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    expect(query.get('startDateTime')).toBe('2026-01-01T00:00:00.000Z');
    expect(query.get('endDateTime')).toBe('2026-02-01T00:00:00.000Z');
  });

  it('names the task list delta for todo, requiring the listId', () => {
    expect(initialDeltaUrl('todo', { listId: 'list-1' })).toBe('/me/todo/lists/list-1/tasks/delta');
    expect(() => initialDeltaUrl('todo')).toThrow();
  });

  it('names the drive root delta, requiring the driveId', () => {
    const url = initialDeltaUrl('drive', { driveId: 'b!aBc/dEf' });
    expect(url.startsWith('/drives/b!aBc%2FdEf/root/delta?')).toBe(true);
    expect(() => initialDeltaUrl('drive')).toThrow();
  });

  it('selects cTag on drive delta — the field content-change detection needs', () => {
    // eTag also bumps on a rename, so skipping on it would re-download and
    // re-embed files whose content never changed.
    const url = initialDeltaUrl('drive', { driveId: 'd1' });
    expect(url).toContain('cTag');
    // `deleted` is how drive delta signals removal — mail's @removed never
    // appears here, and missing this field means missing every deletion.
    expect(url).toContain('deleted');
  });

  it('does not start from token=latest, which would skip existing content', () => {
    // A new watch exists to index what is ALREADY in the library.
    expect(initialDeltaUrl('drive', { driveId: 'd1' })).not.toContain('token=latest');
  });
});

describe('runDeltaRound', () => {
  it('follows nextLinks, accumulates items, and returns the final deltaLink', async () => {
    const page2 = `${GRAPH_BASE_URL}/me/messages/delta?$skiptoken=t2`;
    const fetchMock = auth
      .mockResolvedValueOnce(
        jsonResponse(200, { value: [{ id: 'm1' }, { id: 'm2' }], '@odata.nextLink': page2 })
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          value: [{ id: 'm3' }],
          '@odata.deltaLink': `${GRAPH_BASE_URL}/me/messages/delta?$deltatoken=d1`,
        })
      );

    const result = await settle(runDeltaRound(auth, "/me/mailFolders('inbox')/messages/delta"));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.val.items).toEqual([{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }]);
      expect(result.val.deltaLink).toBe(`${GRAPH_BASE_URL}/me/messages/delta?$deltatoken=d1`);
      expect(result.val.nextLink).toBeNull();
    }

    // The nextLink is followed verbatim as an absolute URL.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![0]).toBe(page2);
  });

  it('sends the plain-text body preference on every page', async () => {
    const fetchMock = auth
      .mockResolvedValueOnce(
        jsonResponse(200, {
          value: [],
          '@odata.nextLink': `${GRAPH_BASE_URL}/delta?$skiptoken=t2`,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { value: [], '@odata.deltaLink': `${GRAPH_BASE_URL}/delta?d=1` })
      );

    await settle(runDeltaRound(auth, '/me/calendarView/delta?startDateTime=a&endDateTime=b'));

    for (const [, init] of fetchMock.mock.calls) {
      const prefer = new Headers(init?.headers).get('Prefer') ?? '';
      expect(prefer).toContain('outlook.body-content-type="text"');
      // Pages are size-capped too: unbounded pages of full mail bodies once
      // outlived the client timeout, wedging a series on one heavy page.
      expect(prefer).toContain('odata.maxpagesize=25');
    }
  });

  it('returns null for both links when Graph produces neither', async () => {
    auth.mockResolvedValue(jsonResponse(200, { value: [] }));

    const result = await settle(runDeltaRound(auth, '/me/messages/delta'));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.val.deltaLink).toBeNull();
      expect(result.val.nextLink).toBeNull();
    }
  });

  it('stops at the page cap and hands back the unfollowed nextLink to resume from', async () => {
    // A fresh Response per call — a body is single-use.
    const fetchMock = auth.mockImplementation(async () =>
      jsonResponse(200, {
        value: [{ id: 'x' }],
        '@odata.nextLink': `${GRAPH_BASE_URL}/delta?$skiptoken=again`,
      })
    );

    const result = await settle(runDeltaRound(auth, '/me/messages/delta'));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.val.deltaLink).toBeNull();
      // The continuation the cap cut off — the caller stores it as the
      // cursor so the next round resumes instead of restarting the series.
      expect(result.val.nextLink).toBe(`${GRAPH_BASE_URL}/delta?$skiptoken=again`);
      expect(result.val.items).toHaveLength(50);
    }
    expect(fetchMock).toHaveBeenCalledTimes(50);
  });

  it('honours a caller-supplied page cap, so one big library cannot hog a sweep', async () => {
    const fetchMock = auth.mockImplementation(async () =>
      jsonResponse(200, {
        value: [{ id: 'x' }],
        '@odata.nextLink': `${GRAPH_BASE_URL}/delta?$skiptoken=again`,
      })
    );

    const result = await settle(runDeltaRound(auth, '/drives/d1/root/delta', { maxPages: 3 }));

    expect(fetchMock).toHaveBeenCalledTimes(3);
    if (result.ok) {
      expect(result.val.items).toHaveLength(3);
      // The cursor still advances — a capped round resumes, never restarts.
      expect(result.val.nextLink).toBe(`${GRAPH_BASE_URL}/delta?$skiptoken=again`);
    }
  });

  it('propagates a page failure', async () => {
    // 500, not 503: a throttled page is now re-sent after a pause (fetch.ts),
    // and this test is about the failure that reaches the caller.
    auth.mockResolvedValue(jsonResponse(500, {}));

    const result = await settle(runDeltaRound(auth, '/me/messages/delta'));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.err.type).toBe('GRAPH_API_ERROR');
  });
});
