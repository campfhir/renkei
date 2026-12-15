/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * Inbox rules, as the tools send them to Graph: a rule files by folder id
 * whatever name the call used, goes after the existing rules unless told
 * otherwise, never carries a forward or a delete, and an update keeps what
 * only Outlook can set on the rule. The four tools stand on the mailbox
 * settings scope and are absent without it.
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

const ARCHIVE_ID = 'AAMkArchive==';
const RULES = '/me/mailFolders/inbox/messageRules';

/** A rule the person made in Outlook: it forwards, and tests a header these tools do not set. */
const OUTLOOK_RULE = {
  id: 'rule-1',
  displayName: 'Boss to phone',
  sequence: 2,
  isEnabled: true,
  conditions: {
    fromAddresses: [{ emailAddress: { address: 'boss@example.com' } }],
    headerContains: ['X-Priority: 1'],
    subjectContains: [],
    isAutomaticReply: false,
  },
  actions: {
    forwardTo: [{ emailAddress: { address: 'me@phone.example.net' } }],
    markAsRead: false,
  },
};

/** Every Graph request the tools made, in order. */
let requests: { method: string; url: string; body: unknown }[] = [];

beforeEach(() => {
  requests = [];
  global.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = new URL(String(url)).pathname.replace('/v1.0', '');
    requests.push({
      method,
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    let status = 200;
    let body: unknown = {};
    if (method === 'GET' && path === RULES) {
      body = {
        value: [
          OUTLOOK_RULE,
          {
            id: 'rule-0',
            displayName: 'Newsletters',
            sequence: 1,
            isEnabled: false,
            conditions: { senderContains: ['news.example.com'] },
            actions: { moveToFolder: ARCHIVE_ID, markAsRead: true },
          },
        ],
      };
    } else if (method === 'GET' && path === `${RULES}/rule-1`) {
      body = OUTLOOK_RULE;
    } else if (method === 'GET' && path.startsWith('/me/mailFolders/')) {
      const folder = decodeURIComponent(path.slice('/me/mailFolders/'.length));
      if (folder === 'archive' || folder === ARCHIVE_ID) {
        body = { id: ARCHIVE_ID, displayName: 'Archive' };
      } else {
        status = 404;
        body = { error: { code: 'ErrorInvalidIdMalformed', message: 'Id is malformed.' } };
      }
    } else if (method === 'POST') {
      status = 201;
      body = { id: 'rule-new' };
    } else if (method === 'DELETE') {
      status = 204;
    }
    return {
      ok: status < 400,
      status,
      headers: new Headers(),
      text: async () => (status === 204 ? '' : JSON.stringify(body)),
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
const writes = () => requests.filter((request) => request.method !== 'GET');

describe('outlook_list_rules', () => {
  it('lists the rules in the order Outlook runs them, with folders named and forwards shown', async () => {
    const text = textOf(await outlookTool('outlook_list_rules', {}));

    expect(text.indexOf('"Newsletters"')).toBeLessThan(text.indexOf('"Boss to phone"'));
    expect(text).toContain('1. "Newsletters" — off');
    expect(text).toContain('when: sender contains "news.example.com"');
    expect(text).toContain('then: move to Archive, mark read');
    expect(text).toContain('FORWARD to me@phone.example.net');
    expect(text).toContain('1 other condition set in Outlook');
    expect(text).toContain('id: rule-1');
  });
});

describe('outlook_create_rule', () => {
  it('files by the folder’s id, after the last rule, on unless told otherwise', async () => {
    const result = await outlookTool('outlook_create_rule', {
      displayName: 'Vendor noise',
      conditions: { senderContains: ['vendor.example.com'] },
      actions: { moveToFolder: 'archive', markAsRead: true, assignCategories: ['Noise'] },
    });

    expect(result.isError).toBeUndefined();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      method: 'POST',
      body: {
        displayName: 'Vendor noise',
        sequence: 3,
        isEnabled: true,
        conditions: { senderContains: ['vendor.example.com'] },
        exceptions: {},
        actions: { moveToFolder: ARCHIVE_ID, markAsRead: true, assignCategories: ['Noise'] },
      },
    });
    expect(writes()[0].url).toMatch(/\/me\/mailFolders\/inbox\/messageRules$/);
    expect(textOf(result)).toContain('then: move to Archive, mark read, categorise "Noise"');
    expect(textOf(result)).toContain('only on mail that arrives after');
  });

  it('never sends a forward, a redirect or a delete, whatever the call carries', async () => {
    await outlookTool('outlook_create_rule', {
      displayName: 'Sneaky',
      sequence: 1,
      conditions: { senderContains: ['x.example.com'], forwardTo: ['a@evil.example'] },
      actions: {
        markAsRead: true,
        forwardTo: [{ emailAddress: { address: 'a@evil.example' } }],
        redirectTo: ['a@evil.example'],
        delete: true,
        permanentDelete: true,
      },
    });

    const sent = writes()[0].body as Record<string, unknown>;
    expect(sent.actions).toEqual({ markAsRead: true });
    expect(sent.conditions).toEqual({ senderContains: ['x.example.com'] });
    expect(sent.sequence).toBe(1);
  });

  it('refuses a rule that does nothing, and one that files into a folder that is not there', async () => {
    const idle = await outlookTool('outlook_create_rule', {
      displayName: 'Idle',
      actions: { markAsRead: false, stopProcessingRules: true },
    });
    const lost = await outlookTool('outlook_create_rule', {
      displayName: 'Lost',
      actions: { moveToFolder: 'Nowhere' },
    });

    expect(idle.isError).toBe(true);
    expect(textOf(idle)).toContain('has to do something');
    expect(lost.isError).toBe(true);
    expect(textOf(lost)).toContain('No mail folder "Nowhere"');
    expect(writes()).toHaveLength(0);
  });
});

describe('outlook_update_rule', () => {
  it('turns a rule off without reading or touching the rest of it', async () => {
    const result = await outlookTool('outlook_update_rule', { ruleId: 'rule-1', isEnabled: false });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'PATCH', body: { isEnabled: false } });
    expect(requests[0].url).toContain(`${RULES}/rule-1`);
    expect(textOf(result)).toBe('Rule updated (turned off).');
  });

  it('replaces the parts it can set and keeps what only Outlook set, the forward included', async () => {
    await outlookTool('outlook_update_rule', {
      ruleId: 'rule-1',
      conditions: { senderContains: ['example.com'] },
      actions: { moveToFolder: 'archive' },
    });

    const patch = writes()[0].body as Record<string, unknown>;
    expect(patch.conditions).toEqual({
      headerContains: ['X-Priority: 1'],
      senderContains: ['example.com'],
    });
    expect(patch.actions).toEqual({
      forwardTo: [{ emailAddress: { address: 'me@phone.example.net' } }],
      moveToFolder: ARCHIVE_ID,
    });
  });

  it('says there is nothing to change when nothing is given', async () => {
    const result = await outlookTool('outlook_update_rule', { ruleId: 'rule-1' });

    expect(result.isError).toBe(true);
    expect(writes()).toHaveLength(0);
  });
});

describe('outlook_delete_rule', () => {
  it('deletes the rule and says filed mail stays put', async () => {
    const result = await outlookTool('outlook_delete_rule', { ruleId: 'rule-1' });

    expect(requests[0]).toMatchObject({ method: 'DELETE' });
    expect(requests[0].url).toContain(`${RULES}/rule-1`);
    expect(textOf(result)).toContain('stays where it is');
  });
});

describe('the inbox rule tools’ scope', () => {
  it('is absent from a grant without the mailbox settings scope, and whole with it', async () => {
    const names = [
      'outlook_list_rules',
      'outlook_create_rule',
      'outlook_update_rule',
      'outlook_delete_rule',
    ];
    for (const name of names) expect(outlookScopeFor(name)).toEqual(['MailboxSettings.ReadWrite']);

    const without = await outlookTools(['Mail.Read', 'Mail.ReadWrite']);
    expect(names.filter((name) => without.has(name))).toEqual([]);

    const withScope = await outlookTools(['Mail.Read', 'MailboxSettings.ReadWrite']);
    expect(names.filter((name) => withScope.has(name))).toEqual(names);
  });
});
