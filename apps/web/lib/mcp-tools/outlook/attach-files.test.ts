/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * attachFiles on the send tools: a shared file's link goes under the text,
 * a copy goes on the message, and a file that is not ready stops the
 * email. How a file is made ready is file-attachments.test.ts's.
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

const fileAttachments = jest.fn();
jest.mock('./file-attachments', () => ({
  ...jest.requireActual('./file-attachments'),
  fileAttachments: (...args: unknown[]) => fileAttachments(...args),
}));

import { registerOutlookTools } from './index';
import { oauthGraphAuth } from '../graph/graph-auth';

type ToolResult = {
  content: { type: string; text?: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;
type ToolConfig = { inputSchema: { shape: Record<string, unknown> } };

let requests: { method: string; url: string; body: unknown; prefer: string }[] = [];

const GRAPH = 'https://graph.microsoft.com/v1.0';

function answer(method: string, url: string): { status: number; body: unknown } {
  const path = url.slice(GRAPH.length);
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

const MAIL = { to: ['lee@example.com'], subject: 'Q3 numbers', body: 'See the numbers.' };
const LINK = { name: 'q3.pdf', url: 'https://contoso.sharepoint.com/:b:/g/x' };
const COPY = {
  ref: 'onedrive:Reports/q3.pdf',
  name: 'q3.pdf',
  contentType: 'application/pdf',
  bytes: new Uint8Array([37, 80, 68, 70]),
};
const FILE_ATTACHMENT = {
  '@odata.type': '#microsoft.graph.fileAttachment',
  name: 'q3.pdf',
  contentType: 'application/pdf',
  contentBytes: 'JVBERg==',
};

const ready = (more: Record<string, unknown>) =>
  fileAttachments.mockResolvedValue({
    ok: true,
    copies: [],
    links: [],
    shared: '',
    note: '',
    ...more,
  });

/** A message as Graph is sent it: whole in a direct send, or as a draft's own fields. */
type SentMessage = { body: { content: string }; attachments?: unknown };

const bodyOf = (path: string) =>
  requests.find((request) => request.url === `${GRAPH}${path}`)?.body as SentMessage & {
    message: SentMessage;
  };

beforeEach(() => {
  fileAttachments.mockReset();
  ready({});
});

describe('attachFiles', () => {
  it('hands the references, and how they should go, to be made ready', async () => {
    const { call } = await tools();
    await call('outlook_send_mail', {
      ...MAIL,
      attachFiles: ['onedrive:Reports/q3.pdf'],
      cc: ['dana@example.com'],
      attachAs: 'link',
      uploadTo: 'onedrive:Clients',
      shareAccess: { with: 'people' },
    });
    expect(fileAttachments.mock.calls[0]?.[2]).toEqual({
      refs: ['onedrive:Reports/q3.pdf'],
      attachAs: 'link',
      uploadTo: 'onedrive:Clients',
      shareAccess: { with: 'people' },
      recipients: ['lee@example.com', 'dana@example.com'],
    });
  });

  it('sends a shared file as a link under the text, with nothing attached', async () => {
    ready({ links: [LINK], shared: 'everyone in the organization can view' });
    const { call } = await tools();
    const result = await call('outlook_send_mail', { ...MAIL, attachFiles: ['onedrive:q3.pdf'] });
    const message = bodyOf('/me/sendMail').message;
    expect(message.body.content).toContain('See the numbers.');
    expect(message.body.content).toContain(
      '<a href="https://contoso.sharepoint.com/:b:/g/x">q3.pdf</a>'
    );
    expect(message).not.toHaveProperty('attachments');
    expect(result.content[0]?.text).toContain(
      'Shared as links (everyone in the organization can view): q3.pdf.'
    );
  });

  it('sends a copy on the message, and passes on why it was not a link', async () => {
    ready({ copies: [COPY], note: 'The person has no OneDrive to share from.' });
    const { call } = await tools();
    const result = await call('outlook_send_mail', { ...MAIL, attachFiles: ['onedrive:q3.pdf'] });
    expect(bodyOf('/me/sendMail').message.attachments).toEqual([FILE_ATTACHMENT]);
    expect(result.content[0]?.text).toContain('Attached: q3.pdf.');
    expect(result.content[0]?.text).toContain('no OneDrive');
  });

  it('sends nothing when a file is not ready', async () => {
    fileAttachments.mockResolvedValue({
      ok: false,
      error: 'q3.pdf could not be shared: Forbidden',
    });
    const { call } = await tools();
    const result = await call('outlook_send_mail', { ...MAIL, attachFiles: ['onedrive:q3.pdf'] });
    expect(result.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it('refuses copies over 3 MB on a direct send, which has no draft to upload them to', async () => {
    ready({ copies: [{ ...COPY, bytes: new Uint8Array(3 * 1024 * 1024 + 1) }] });
    const { call } = await tools();
    const result = await call('outlook_send_mail', { ...MAIL, attachFiles: ['onedrive:q3.pdf'] });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('outlook_send_mail_preview');
    expect(requests).toHaveLength(0);
  });

  it('previews the links in the text the person edits, and names the copies for the card', async () => {
    ready({ links: [LINK], copies: [COPY] });
    const { call } = await tools();
    const result = await call('outlook_send_mail_preview', {
      ...MAIL,
      attachFiles: ['onedrive:q3.pdf', 'onedrive:Reports/q3.pdf'],
    });
    expect(paths()).toEqual(['POST /me/messages', 'POST /me/messages/draft-new/attachments']);
    expect(bodyOf('/me/messages/draft-new/attachments')).toEqual(FILE_ATTACHMENT);
    expect(result.structuredContent).toMatchObject({
      body: expect.stringContaining('[q3.pdf](<https://contoso.sharepoint.com/:b:/g/x>)'),
      attachedFiles: [{ ref: 'onedrive:Reports/q3.pdf', name: 'q3.pdf' }],
    });
  });

  it('puts a reply’s links under its text and its copies on its draft', async () => {
    ready({ links: [LINK], copies: [COPY] });
    const { call } = await tools();
    await call('outlook_reply_message', {
      messageId: 'msg-1',
      comment: 'Here it is.',
      attachFiles: ['onedrive:q3.pdf'],
    });
    expect(bodyOf('/me/messages/draft-reply').body.content).toContain('>q3.pdf</a>');
    expect(paths().filter((path) => !path.startsWith('GET'))).toEqual([
      'POST /me/messages/msg-1/createReply',
      'PATCH /me/messages/draft-reply',
      'POST /me/messages/draft-reply/attachments',
      'POST /me/messages/draft-reply/send',
    ]);
  });

  it('attaches the copies again, as copies, to the draft rebuilt for an edited reply', async () => {
    ready({ copies: [COPY] });
    const { call } = await tools();
    await call('outlook_send_draft_confirm', {
      draftId: 'draft-old',
      overrides: { comment: 'Edited on the card.' },
      replyTo: { messageId: 'msg-1', kind: 'reply', attachFiles: ['onedrive:Reports/q3.pdf'] },
    });
    expect(fileAttachments.mock.calls[0]?.[2]).toEqual({
      refs: ['onedrive:Reports/q3.pdf'],
      attachAs: 'copy',
    });
    expect(paths()).toContain('POST /me/messages/draft-reply/attachments');
  });
});
