/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * attachEventIds on the send tools: the events named are read from the
 * calendar and ride on the email as calendar items, on a direct send, on a
 * previewed draft and on a reply; an event that cannot be read stops the
 * email; and a grant that may not read the calendar is not offered it.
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

import { registerOutlookTools } from './index';
import { oauthGraphAuth } from '../graph/graph-auth';

type ToolResult = {
  content: { type: string; text?: string }[];
  isError?: boolean;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;
type ToolConfig = { inputSchema: { shape: Record<string, unknown> } };

let requests: { method: string; url: string; body: unknown; prefer: string }[] = [];
let missingEvent = '';

const GRAPH = 'https://graph.microsoft.com/v1.0';

const BUDGET_REVIEW = {
  id: 'evt-1',
  subject: 'Budget review',
  body: { contentType: 'html', content: '<p>Bring the Q3 numbers.</p>' },
  start: { dateTime: '2026-09-16T11:00:00.0000000', timeZone: 'America/Chicago' },
  end: { dateTime: '2026-09-16T11:30:00.0000000', timeZone: 'America/Chicago' },
  isAllDay: false,
  location: { displayName: 'Room 4' },
  attendees: [{ type: 'required', emailAddress: { address: 'dana@example.com', name: 'Dana' } }],
  type: 'singleInstance',
  recurrence: null,
};

const ITEM_ATTACHMENT = {
  '@odata.type': '#microsoft.graph.itemAttachment',
  name: 'Budget review',
  item: {
    '@odata.type': 'microsoft.graph.event',
    subject: 'Budget review',
    body: { contentType: 'HTML', content: '<p>Bring the Q3 numbers.</p>' },
    start: { dateTime: '2026-09-16T11:00:00.0000000', timeZone: 'America/Chicago' },
    end: { dateTime: '2026-09-16T11:30:00.0000000', timeZone: 'America/Chicago' },
    location: { displayName: 'Room 4' },
    attendees: [{ type: 'required', emailAddress: { address: 'dana@example.com', name: 'Dana' } }],
  },
};

function answer(method: string, url: string): { status: number; body: unknown } {
  const path = url.slice(GRAPH.length);
  if (method === 'GET' && path.startsWith('/me/events/')) {
    return missingEvent && path.includes(missingEvent)
      ? { status: 404, body: { error: { code: 'ErrorItemNotFound', message: 'Not found.' } } }
      : { status: 200, body: BUDGET_REVIEW };
  }
  if (method === 'POST' && path.endsWith('/createReply')) {
    return {
      status: 201,
      body: {
        id: 'draft-reply',
        subject: 'RE: Numbers',
        body: { contentType: 'html', content: '<p>quoted</p>' },
        toRecipients: [{ emailAddress: { address: 'dana@example.com' } }],
        webLink: 'https://o/reply',
      },
    };
  }
  if (method === 'POST' && path === '/me/messages') {
    return { status: 201, body: { id: 'draft-new', webLink: 'https://o/new' } };
  }
  if (method === 'GET') return { status: 200, body: { subject: 'RE: Numbers' } };
  return { status: 202, body: null };
}

beforeEach(() => {
  requests = [];
  missingEvent = '';
  global.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
      prefer: new Headers(init?.headers).get('Prefer') ?? '',
    });
    const { status, body } = answer(method, String(url));
    const text = body === null ? '' : JSON.stringify(body);
    return {
      ok: status < 400,
      status,
      headers: new Headers(),
      text: async () => text,
      json: async () => body,
    };
  }) as unknown as typeof fetch;
});

async function tools(graphScopes?: string[]) {
  const handlers = new Map<string, ToolHandler>();
  const configs = new Map<string, ToolConfig>();
  const server = {
    registerTool: (toolName: string, config: ToolConfig, handler: ToolHandler) => {
      handlers.set(toolName, handler);
      configs.set(toolName, config);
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
  const call = (name: string, args: Record<string, unknown>) => {
    const handler = handlers.get(name);
    if (!handler) throw new Error(`${name} was not registered`);
    return handler(args);
  };
  return { call, configs };
}

const paths = () =>
  requests.map((request) => `${request.method} ${request.url.slice(GRAPH.length)}`);

const MAIL = { to: ['lee@example.com'], subject: 'Budget review invite', body: 'See attached.' };

describe('attachEventIds', () => {
  it('sends an email with the event on it as a calendar item', async () => {
    const { call } = await tools();
    const result = await call('outlook_send_mail', { ...MAIL, attachEventIds: ['evt-1'] });
    expect(result.isError).toBeFalsy();
    expect(paths()).toEqual([
      `GET /me/events/evt-1?$select=id,subject,body,start,end,isAllDay,location,attendees,recurrence,type`,
      'POST /me/sendMail',
    ]);
    // The body as Outlook holds it, not the text the read tools ask for.
    expect(requests[0]?.prefer).toContain('outlook.body-content-type="html"');
    expect(requests[1]?.body).toMatchObject({ message: { attachments: [ITEM_ATTACHMENT] } });
    expect(result.content[0]?.text).toContain('Attached: Budget review.');
  });

  it('sends no attachments when none are named', async () => {
    const { call } = await tools();
    await call('outlook_send_mail', MAIL);
    expect(paths()).toEqual(['POST /me/sendMail']);
    expect(requests[0]?.body).not.toHaveProperty('message.attachments');
  });

  it('sends nothing when an event cannot be read', async () => {
    missingEvent = 'evt-gone';
    const { call } = await tools();
    const result = await call('outlook_send_mail', {
      ...MAIL,
      attachEventIds: ['evt-1', 'evt-gone'],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Event evt-gone could not be attached');
    expect(paths().filter((path) => path.startsWith('POST'))).toEqual([]);
  });

  it('refuses more events than an email may carry before calling Graph', async () => {
    const { call } = await tools();
    const result = await call('outlook_send_mail', {
      ...MAIL,
      attachEventIds: Array.from({ length: 11 }, (_, index) => `evt-${index}`),
    });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('puts the event on a previewed draft and names it for the card', async () => {
    const { call } = await tools();
    const result = (await call('outlook_send_mail_preview', {
      ...MAIL,
      attachEventIds: ['evt-1'],
    })) as ToolResult & { structuredContent: Record<string, unknown> };
    expect(requests[1]?.body).toMatchObject({ attachments: [ITEM_ATTACHMENT] });
    expect(result.structuredContent.attachedEvents).toEqual([
      { id: 'evt-1', name: 'Budget review' },
    ]);
  });

  it('attaches to a reply’s draft before it is sent', async () => {
    const { call } = await tools();
    const result = await call('outlook_reply_message', {
      messageId: 'msg-1',
      comment: 'Invite attached.',
      attachEventIds: ['evt-1'],
    });
    expect(result.isError).toBeFalsy();
    expect(paths().filter((path) => !path.startsWith('GET'))).toEqual([
      'POST /me/messages/msg-1/createReply',
      'PATCH /me/messages/draft-reply',
      'POST /me/messages/draft-reply/attachments',
      'POST /me/messages/draft-reply/send',
    ]);
    expect(requests.find((request) => request.url.endsWith('/attachments'))?.body).toEqual(
      ITEM_ATTACHMENT
    );
  });

  it('attaches again to the draft rebuilt for an edited reply', async () => {
    const { call } = await tools();
    const result = await call('outlook_send_draft_confirm', {
      draftId: 'draft-old',
      overrides: { comment: 'Edited on the card.' },
      replyTo: { messageId: 'msg-1', kind: 'reply', attachEventIds: ['evt-1'] },
    });
    expect(result.isError).toBeFalsy();
    expect(paths()).toContain('POST /me/messages/draft-reply/attachments');
    expect(paths().at(-1)).toBe('DELETE /me/messages/draft-old');
  });

  it('is offered only on a grant that may read the calendar', async () => {
    const mailOnly = await tools(['Mail.Send']);
    expect(mailOnly.configs.get('outlook_send_mail')?.inputSchema.shape).not.toHaveProperty(
      'attachEventIds'
    );
    const withCalendar = await tools(['Mail.Send', 'Calendars.Read']);
    for (const name of [
      'outlook_send_mail',
      'outlook_reply_message',
      'outlook_reply_all_message',
      'outlook_forward_message',
      'outlook_send_mail_preview',
      'outlook_reply_preview',
      'outlook_reply_all_preview',
      'outlook_forward_preview',
    ]) {
      expect(withCalendar.configs.get(name)?.inputSchema.shape).toHaveProperty('attachEventIds');
    }
  });
});
