/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * Follow-ups and the mailbox's category list, as the tools send them to
 * Graph: a flag carries its dates and reminder in one PATCH, a request that
 * makes no sense is refused before Graph is asked, and the category tools
 * speak colour names while Graph gets its presets. The four category tools
 * stand on their own scope and are absent without it.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';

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

import { outlookScopeFor, registerOutlookTools } from './index';
import { oauthGraphAuth } from '../graph/graph-auth';

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

const CATEGORY = '5a9a6aa8-b65f-4357-b1f9-60c6bf6330d8';

/** Every Graph request the tools made, in order. */
let requests: { method: string; url: string; body: unknown }[] = [];

beforeEach(() => {
  requests = [];
  global.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const list = method === 'GET' && String(url).endsWith('/me/outlook/masterCategories');
    const body = list
      ? {
          value: [
            { id: CATEGORY, displayName: 'Waiting on reply', color: 'preset3' },
            { id: 'other', displayName: 'Plain', color: 'none' },
          ],
        }
      : method === 'POST'
        ? { id: CATEGORY, displayName: 'Waiting on reply', color: 'preset3' }
        : {};
    return {
      ok: true,
      status: method === 'POST' ? 201 : method === 'DELETE' ? 204 : 200,
      headers: new Headers(),
      text: async () => (method === 'DELETE' ? '' : JSON.stringify(body)),
      json: async () => body,
    };
  }) as unknown as typeof fetch;
});

async function outlookTools(graphScopes?: string[]): Promise<Map<string, ToolHandler>> {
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
    ...(graphScopes ? { graphScopes } : {}),
  } as MCPToolContext;
  await registerOutlookTools(server, context, oauthGraphAuth(context));
  return registered;
}

async function outlookTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const handler = (await outlookTools()).get(name);
  if (!handler) throw new Error(`${name} was not registered`);
  return handler(args);
}

const textOf = (result: ToolResult): string => result.content[0]?.text ?? '';

describe('outlook_flag_message', () => {
  it('flags a message with nothing but the state when no dates are given', async () => {
    const result = await outlookTool('outlook_flag_message', {
      messageId: 'm1',
      status: 'flagged',
    });

    expect(result.isError).toBeUndefined();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      method: 'PATCH',
      body: { flag: { flagStatus: 'flagged' } },
    });
    expect(requests[0].url).toContain('/me/messages/m1');
  });

  it('sends the follow-up dates and the reminder in the same request', async () => {
    const result = await outlookTool('outlook_flag_message', {
      messageId: 'm1',
      status: 'flagged',
      startDate: '2026-12-08',
      dueDate: '2026-12-10',
      timezone: 'America/Chicago',
      reminderAt: '2026-12-10T09:00:00-06:00',
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].body).toMatchObject({
      flag: {
        flagStatus: 'flagged',
        startDateTime: { dateTime: '2026-12-08T00:00:00', timeZone: 'America/Chicago' },
        dueDateTime: { dateTime: '2026-12-10T00:00:00', timeZone: 'America/Chicago' },
      },
      singleValueExtendedProperties: [
        { value: 'true' },
        { value: '2026-12-10T15:00:00.000Z' },
        { value: '2026-12-10T15:00:00.000Z' },
      ],
    });
    expect(textOf(result)).toBe(
      'Flag set: flagged, start 2026-12-08, due 2026-12-10, reminder at 2026-12-10T09:00:00-06:00.'
    );
  });

  it('refuses a due date on a flag being cleared, and asks Graph nothing', async () => {
    const result = await outlookTool('outlook_flag_message', {
      messageId: 'm1',
      status: 'notFlagged',
      dueDate: '2026-12-10',
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('only go with status "flagged"');
    expect(requests).toHaveLength(0);
  });

  it('says a cleared flag was cleared', async () => {
    const result = await outlookTool('outlook_flag_message', {
      messageId: 'm1',
      status: 'notFlagged',
    });

    expect(textOf(result)).toBe('Flag cleared.');
  });
});

describe('the mailbox’s category list', () => {
  it('lists each category with its colour by name and its id', async () => {
    const result = await outlookTool('outlook_list_categories', {});

    expect(textOf(result)).toBe(
      `Waiting on reply — yellow — id: ${CATEGORY}\nPlain — none — id: other`
    );
  });

  it('creates a category in the colour named, sent as Graph’s preset', async () => {
    const result = await outlookTool('outlook_create_category', {
      displayName: 'Waiting on reply',
      color: 'Yellow',
    });

    expect(requests[0]).toMatchObject({
      method: 'POST',
      body: { displayName: 'Waiting on reply', color: 'preset3' },
    });
    expect(requests[0].url).toMatch(/\/me\/outlook\/masterCategories$/);
    expect(textOf(result)).toBe(`Created category "Waiting on reply" (yellow) — id: ${CATEGORY}.`);
  });

  it('creates a category with no colour when none is named', async () => {
    await outlookTool('outlook_create_category', { displayName: 'Plain' });

    expect(requests[0].body).toEqual({ displayName: 'Plain', color: 'none' });
  });

  it('refuses a colour Outlook does not have, and names the ones it does', async () => {
    const created = await outlookTool('outlook_create_category', {
      displayName: 'X',
      color: 'turquoise',
    });
    const updated = await outlookTool('outlook_update_category', {
      categoryId: CATEGORY,
      color: 'turquoise',
    });

    expect(created.isError).toBe(true);
    expect(updated.isError).toBe(true);
    expect(textOf(created)).toContain('dark cranberry');
    expect(requests).toHaveLength(0);
  });

  it('changes only the colour of a category', async () => {
    const result = await outlookTool('outlook_update_category', {
      categoryId: CATEGORY,
      color: 'dark blue',
    });

    expect(requests[0]).toMatchObject({ method: 'PATCH', body: { color: 'preset22' } });
    expect(requests[0].url).toContain(`/me/outlook/masterCategories/${CATEGORY}`);
    expect(textOf(result)).toBe('Colour set to dark blue.');
  });

  it('deletes a category and says tagged messages keep the name', async () => {
    const result = await outlookTool('outlook_delete_category', { categoryId: CATEGORY });

    expect(requests[0].method).toBe('DELETE');
    expect(requests[0].url).toContain(`/me/outlook/masterCategories/${CATEGORY}`);
    expect(textOf(result)).toContain('keep the name');
  });

  it('is absent from a grant without the mailbox settings scope, and whole with it', async () => {
    const names = [
      'outlook_list_categories',
      'outlook_create_category',
      'outlook_update_category',
      'outlook_delete_category',
    ];
    for (const name of names) expect(outlookScopeFor(name)).toEqual(['MailboxSettings.ReadWrite']);

    const without = await outlookTools(['Mail.Read', 'Mail.ReadWrite']);
    expect(names.filter((name) => without.has(name))).toEqual([]);
    expect(without.has('outlook_categorize_message')).toBe(true);

    const withScope = await outlookTools(['Mail.Read', 'MailboxSettings.ReadWrite']);
    expect(names.filter((name) => withScope.has(name))).toEqual(names);
  });
});
