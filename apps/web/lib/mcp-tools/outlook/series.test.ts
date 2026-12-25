/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * Recurring events across the calendar tools: the list and the get name
 * the series an occurrence belongs to, and outlook_update_event changes
 * one occurrence alone, or the whole series when the repeat itself
 * changes — sending the PATCH to the series master, whichever id the
 * model held.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';

const mockPersonTimeZone = jest.fn(async (): Promise<string | null> => null);
jest.mock('@renkei/user-prefs', () => ({ getPersonTimeZone: () => mockPersonTimeZone() }));
jest.mock('@renkei/provider-grants', () => ({ MICROSOFT: 'microsoft' }));
// The delegate, standing in: `describe` answers the one grant these suites
// need, and the fetcher it hands out sends through global fetch (the Graph
// stub each test installs) — with no Authorization of its own, since the
// real delegate attaches that on its side of the wire.
jest.mock('@renkei/delegate-client', () => {
  const actual =
    jest.requireActual<typeof import('@renkei/delegate-client')>('@renkei/delegate-client');
  return {
    ...actual,
    delegateGrants: () => ({
      describe: jest.fn(async () => ({
        ok: true,
        val: { accountId: 'acct-1', metadata: { upn: 'scott@example.com' } },
      })),
    }),
    grantFetch: jest.fn((ref: Parameters<typeof actual.grantKeyOf>[0]) =>
      actual.authedFetch(
        jest.fn((url: string, init?: RequestInit) => fetch(url, init)),
        actual.grantKeyOf(ref)
      )
    ),
  };
});
jest.mock('@renkei/crypto', () => ({ parseEncryptionKey: () => ({ ok: true, val: 'key' }) }));
jest.mock('@renkei/connector-microsoft', () => ({
  ...jest.requireActual('@renkei/connector-microsoft/src/mail-flag'),
  ...jest.requireActual('@renkei/connector-microsoft/src/mail-categories'),
  ...jest.requireActual('@renkei/connector-microsoft/src/fetch'),
  GRAPH_BASE_URL: 'https://graph.microsoft.com/v1.0',
  BATCH_CHUNK_SIZE: 20,
  graphBatch: jest.requireActual('@renkei/connector-microsoft/src/mail-batch').graphBatch,
  summarizeBatch: jest.requireActual('@renkei/connector-microsoft/src/mail-batch').summarizeBatch,
  withCategoryChanges: jest.requireActual('@renkei/connector-microsoft/src/mail-batch')
    .withCategoryChanges,
  buildMailQueryPath: jest.requireActual('@renkei/connector-microsoft/src/mail-filter')
    .buildMailQueryPath,
}));
jest.mock('@renkei/knowledge', () => ({
  resolveEmbeddingProvider: async () => null,
  resolveKnowledge: async () => null,
  searchKnowledge: async () => ({ ok: true, val: { hits: [], elided: 0 } }),
}));
jest.mock('../knowledge', () => ({ buildKnowledgeVerifiers: async () => new Map() }));
jest.mock('@/lib/logger', () => ({
  logger: {
    info: () => undefined,
    debug: () => undefined,
    verbose: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  },
  secure: (value: unknown) => value,
}));

import { registerOutlookTools } from './index';
import { oauthGraphAuth } from '../graph/graph-auth';
import { settle } from '@/lib/test-support/fake-clock';

type ToolResult = {
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

const MASTER = {
  id: 'evt-master',
  subject: 'Rachel Cheng / Scott 1:1',
  type: 'seriesMaster',
  start: { dateTime: '2026-09-16T11:00:00', timeZone: 'America/Los_Angeles' },
  end: { dateTime: '2026-09-16T11:30:00', timeZone: 'America/Los_Angeles' },
  organizer: { emailAddress: { name: 'Scott', address: 'scott@example.com' } },
  isOrganizer: true,
  recurrence: {
    pattern: { type: 'weekly', interval: 1, daysOfWeek: ['wednesday'] },
    range: { type: 'noEnd', startDate: '2026-09-16' },
  },
  body: { content: 'Weekly 1:1' },
};
const OCCURRENCE = {
  ...MASTER,
  id: 'evt-occ-3',
  type: 'occurrence',
  seriesMasterId: 'evt-master',
  start: { dateTime: '2026-09-30T11:00:00', timeZone: 'America/Los_Angeles' },
  end: { dateTime: '2026-09-30T11:30:00', timeZone: 'America/Los_Angeles' },
  recurrence: null,
};
const SINGLE = {
  id: 'evt-single',
  subject: 'Lunch',
  type: 'singleInstance',
  start: { dateTime: '2026-09-17T12:00:00', timeZone: 'America/Los_Angeles' },
  end: { dateTime: '2026-09-17T13:00:00', timeZone: 'America/Los_Angeles' },
  isOrganizer: true,
  attendees: [
    {
      type: 'required',
      emailAddress: { name: 'Rachel Cheng', address: 'rachel.cheng@nems.org' },
      status: { response: 'accepted' },
    },
    { type: 'optional', emailAddress: { address: 'dev@nems.org' }, status: { response: 'none' } },
  ],
};
const INVITED = { ...SINGLE, id: 'evt-invited', isOrganizer: false };

const HOLIDAY = {
  ...SINGLE,
  id: 'evt-holiday',
  subject: 'Company holiday',
  isAllDay: true,
  start: { dateTime: '2026-09-18T00:00:00', timeZone: 'America/Los_Angeles' },
  end: { dateTime: '2026-09-19T00:00:00', timeZone: 'America/Los_Angeles' },
};

let requests: { method: string; url: string; body: unknown; prefer: string | null }[] = [];

beforeEach(() => {
  requests = [];
  global.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      prefer: new Headers(init?.headers).get('prefer'),
    });
    const path = String(url);
    const body =
      method !== 'GET'
        ? {}
        : path.includes('/calendarView')
          ? { value: [OCCURRENCE, SINGLE, HOLIDAY] }
          : path.includes('/me/events/evt-master')
            ? MASTER
            : path.includes('/me/events/evt-occ-3')
              ? OCCURRENCE
              : path.includes('/me/events/evt-invited')
                ? INVITED
                : SINGLE;
    return {
      ok: true,
      status: method === 'GET' ? 200 : 204,
      text: async () => JSON.stringify(body),
      json: async () => body,
    };
  }) as unknown as typeof fetch;
});

// Graph's rate limiter paces this file's calls on a fake clock (see settle).
beforeAll(() => {
  jest.useFakeTimers();
});
afterAll(() => {
  jest.useRealTimers();
});

async function tool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const registered = new Map<string, ToolHandler>();
  const server = {
    registerTool: (toolName: string, _config: unknown, handler: ToolHandler) => {
      registered.set(toolName, handler);
    },
  } as unknown as McpServer;
  const context = {
    accountId: 'acct-1',
    subject: 'subject-1',
    siteUrl: '',
    apiBaseUrl: '',
    jiraAuth: null,
    maxJqlResults: 100,
  } as MCPToolContext;
  await registerOutlookTools(server, context, oauthGraphAuth(context));
  const handler = registered.get(name);
  if (!handler) throw new Error(`${name} was not registered`);
  return settle(handler(args));
}

const text = (result: ToolResult) => result.content[0]?.text ?? '';

describe('outlook_list_events', () => {
  it('answers in the zone asked for, reads the window in it, and says it beside each time', async () => {
    const result = await tool('outlook_list_events', {
      from: '2026-09-17',
      to: '2026-09-18T00:00:00',
      timezone: 'America/Los_Angeles',
    });
    expect(requests[0].prefer).toContain('outlook.timezone="America/Los_Angeles"');
    const url = decodeURIComponent(requests[0].url);
    expect(url).toContain('startDateTime=2026-09-17T07:00:00.000Z');
    expect(url).toContain('endDateTime=2026-09-18T07:00:00.000Z');
    expect(text(result)).toContain(
      'Lunch — 2026-09-17T12:00:00 → 2026-09-17T13:00:00 (America/Los_Angeles)'
    );
    expect(text(result)).toContain('Company holiday — all day on 2026-09-18 — organizer');
  });

  it('answers in the person’s own zone when none is asked for, and refuses one nobody knows', async () => {
    mockPersonTimeZone.mockResolvedValueOnce('Asia/Tokyo');
    await tool('outlook_list_events', {});
    expect(requests[0].prefer).toContain('outlook.timezone="Asia/Tokyo"');
    const refused = await tool('outlook_list_events', { timezone: 'Mars/Olympus' });
    expect(refused.isError).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('asks Graph for the series fields and names the series an occurrence belongs to', async () => {
    const result = await tool('outlook_list_events', {});
    expect(requests[0].url).toContain('type,seriesMasterId');
    expect(text(result)).toContain('one occurrence of a series (series id: evt-master)');
    expect(text(result)).toContain('Lunch');
  });
});

describe('outlook_get_event', () => {
  it('says how a series repeats', async () => {
    const result = await tool('outlook_get_event', { eventId: 'evt-master' });
    expect(requests[0].url).toContain('recurrence');
    expect(text(result)).toContain('a recurring series');
    expect(text(result)).toContain('Repeats: every week on Wednesday');
  });

  it('points an occurrence at its series without claiming it repeats itself', async () => {
    const result = await tool('outlook_get_event', { eventId: 'evt-occ-3' });
    expect(text(result)).toContain('series id: evt-master');
    expect(text(result)).not.toContain('Repeats:');
  });
});

describe('outlook_update_event', () => {
  it('changes one occurrence alone by default', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-occ-3',
      start: '2026-09-30T14:00:00',
      end: '2026-09-30T14:30:00',
    });
    expect(result.isError).toBeFalsy();
    expect(requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);
    expect(requests[1].url).toContain('/me/events/evt-occ-3');
    expect(requests[1].body).toEqual({
      start: { dateTime: '2026-09-30T14:00:00', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-09-30T14:30:00', timeZone: 'America/Los_Angeles' },
    });
    expect(text(result)).toContain('this occurrence only');
  });

  it('sends a new repeat to the series master, with the range on the series’ own start', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-occ-3',
      recurrence: { frequency: 'weekly', interval: 2, daysOfWeek: ['monday', 'wednesday'] },
    });
    expect(result.isError).toBeFalsy();
    expect(requests.map((request) => request.method)).toEqual(['GET', 'GET', 'PATCH']);
    expect(requests[1].url).toContain('/me/events/evt-master');
    expect(requests[2].url).toContain('/me/events/evt-master');
    expect(requests[2].body).toEqual({
      recurrence: {
        pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday', 'wednesday'] },
        range: {
          type: 'noEnd',
          startDate: '2026-09-16',
          recurrenceTimeZone: 'America/Los_Angeles',
        },
      },
    });
    expect(text(result)).toContain('the whole series');
    expect(text(result)).toContain('now repeats every other week on Monday and Wednesday');
  });

  it('scope "series" sends an ordinary change to the master too', async () => {
    await tool('outlook_update_event', {
      eventId: 'evt-occ-3',
      scope: 'series',
      location: 'Room 2',
    });
    expect(requests[2].url).toContain('/me/events/evt-master');
    expect(requests[2].body).toEqual({ location: { displayName: 'Room 2' } });
  });

  it('stopRepeating clears the recurrence on the master', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-master',
      stopRepeating: true,
    });
    expect(requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);
    expect(requests[1].body).toEqual({ recurrence: null });
    expect(text(result)).toContain('no longer repeats');
  });

  it('makes a single event recurring', async () => {
    await tool('outlook_update_event', {
      eventId: 'evt-single',
      recurrence: '{"frequency":"monthly","occurrences":"3"}',
    });
    expect(requests[1].body).toMatchObject({
      recurrence: {
        pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: 17 },
        range: { type: 'numbered', startDate: '2026-09-17', numberOfOccurrences: 3 },
      },
    });
  });

  it('refuses an empty change, a contradictory one, and a bad repeat before calling Graph', async () => {
    const empty = await tool('outlook_update_event', { eventId: 'evt-single' });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toContain('Nothing to change');

    const both = await tool('outlook_update_event', {
      eventId: 'evt-single',
      recurrence: { frequency: 'daily' },
      stopRepeating: true,
    });
    expect(both.isError).toBe(true);

    const bad = await tool('outlook_update_event', {
      eventId: 'evt-single',
      recurrence: { frequency: 'fortnightly' },
    });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('recurrence.frequency');
    expect(requests.filter((request) => request.method === 'PATCH')).toHaveLength(0);
  });
});

describe('outlook_update_event allDay', () => {
  it('makes a timed event all-day on the day it falls on, read in the person’s zone', async () => {
    mockPersonTimeZone.mockResolvedValueOnce('America/Los_Angeles');
    const result = await tool('outlook_update_event', { eventId: 'evt-single', allDay: true });
    expect(result.isError).toBeFalsy();
    expect(requests[0].prefer).toContain('outlook.timezone="America/Los_Angeles"');
    expect(requests[1].body).toEqual({
      isAllDay: true,
      start: { dateTime: '2026-09-17T00:00:00', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-09-18T00:00:00', timeZone: 'America/Los_Angeles' },
    });
    expect(text(result)).toContain('now all day on 2026-09-17');
  });

  it('takes start and end as the first and last day', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-single',
      allDay: true,
      start: '2026-12-28',
      end: '2026-12-31',
      timezone: 'America/Chicago',
    });
    expect(requests[1].body).toEqual({
      isAllDay: true,
      start: { dateTime: '2026-12-28T00:00:00', timeZone: 'America/Chicago' },
      end: { dateTime: '2027-01-01T00:00:00', timeZone: 'America/Chicago' },
    });
    expect(text(result)).toContain('now all day from 2026-12-28 through 2026-12-31');
  });

  it('makes an all-day event timed only with both times, and refuses a zone nobody knows', async () => {
    const untimed = await tool('outlook_update_event', { eventId: 'evt-single', allDay: false });
    expect(untimed.isError).toBe(true);
    const unknown = await tool('outlook_update_event', {
      eventId: 'evt-single',
      allDay: true,
      timezone: 'Mars/Olympus',
    });
    expect(unknown.isError).toBe(true);
    expect(requests).toHaveLength(0);
    await tool('outlook_update_event', {
      eventId: 'evt-single',
      allDay: false,
      start: '2026-09-17T09:00:00',
      end: '2026-09-17T10:00:00',
    });
    expect(requests[1].body).toEqual({
      isAllDay: false,
      start: { dateTime: '2026-09-17T09:00:00', timeZone: 'America/Los_Angeles' },
      end: { dateTime: '2026-09-17T10:00:00', timeZone: 'America/Los_Angeles' },
    });
  });
});

describe('outlook_update_event attendees', () => {
  it('adds and removes invitees, sending the whole list back with the rest of it kept', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-single',
      addRequiredAttendees: ['new.person@nems.org'],
      addOptionalAttendees: ['optional.person@nems.org'],
      removeAttendees: ['Rachel.Cheng@nems.org'],
    });
    expect(result.isError).toBeFalsy();
    expect(requests.map((request) => request.method)).toEqual(['GET', 'PATCH']);
    expect(requests[1].body).toEqual({
      attendees: [
        { emailAddress: { address: 'dev@nems.org' }, type: 'optional' },
        { emailAddress: { address: 'new.person@nems.org' }, type: 'required' },
        { emailAddress: { address: 'optional.person@nems.org' }, type: 'optional' },
      ],
    });
    expect(text(result)).toContain(
      'invited: new.person@nems.org, optional.person@nems.org; removed: rachel.cheng@nems.org'
    );
  });

  it('moves an existing invitee to the other kind without removing them', async () => {
    await tool('outlook_update_event', {
      eventId: 'evt-single',
      addRequiredAttendees: ['DEV@nems.org'],
    });
    expect(requests[1].body).toEqual({
      attendees: [
        {
          emailAddress: { name: 'Rachel Cheng', address: 'rachel.cheng@nems.org' },
          type: 'required',
        },
        { emailAddress: { address: 'dev@nems.org' }, type: 'required' },
      ],
    });
  });

  it('says so when asked to remove someone who was never invited', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-single',
      removeAttendees: ['stranger@nems.org'],
    });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toContain('not on the invite: stranger@nems.org');
  });

  it('refuses to change the invite unless the user is the organizer', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-invited',
      addRequiredAttendees: ['new.person@nems.org'],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Only the organizer');
    expect(requests.filter((request) => request.method === 'PATCH')).toHaveLength(0);
  });

  it('refuses an address both invited and removed, before calling Graph', async () => {
    const result = await tool('outlook_update_event', {
      eventId: 'evt-single',
      addOptionalAttendees: ['dev@nems.org'],
      removeAttendees: ['DEV@nems.org'],
    });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});
