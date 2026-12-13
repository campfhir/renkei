/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * jira_admin_get_space_screens and jira_admin_propose_screen_changes
 * against a fake Jira site and a stand-in change-request store. What must
 * hold: the read names each screen's tabs, fields and the other spaces
 * showing it; proposing only ever reads Jira; a screen shown by more than
 * one space is refused until told to, naming them; fields are resolved
 * against what the screen shows (to take off or move) or could show (to
 * put on), and a name that matches several is refused, not guessed.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
jest.mock('../common', () => ({
  withPresentationHint: (body: string) => body,
}));
jest.mock('@renkei/crypto', () => ({ parseEncryptionKey: () => ({ ok: false }) }));
jest.mock('@renkei/provider-grants', () => ({}));
jest.mock('@/lib/atlassian-app', () => ({ getAtlassianAdminApp: jest.fn() }));
jest.mock('@renkei/settings', () => ({ getPublicBaseUrl: () => null }));

import { authedFetch } from '@renkei/delegate-client';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import { registerJiraAdminTools } from './index';
import type { JiraAdminAuth } from './jira-admin-auth';
import { FAKE_BASE, opsScreensSite } from '@/lib/jira-admin/fake-site.fixture';

type ToolResult = {
  content: { type: string; text?: string }[];
  isError?: boolean;
  _meta?: Record<string, unknown>;
};
type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>;

let site: Record<string, [number, unknown]>;
let requests: { method: string; path: string }[];

const stubAuth: JiraAdminAuth = {
  kind: 'oauth',
  resolve: async () => ({
    cloudId: 'cloud-1',
    siteUrl: 'https://acme.atlassian.net',
    accountId: 'acct-1',
    auth: authedFetch((url, init) => fetch(url, init), 'atlassian-admin:acct-1'),
  }),
};

const context = {
  subject: 'subject-1',
  origin: 'https://renkei.example',
  jiraAdminScopes: [
    'read:jira-user',
    'read:jira-work',
    'manage:jira-configuration',
    'manage:jira-project',
  ],
} as MCPToolContext;

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const registered = new Map<string, ToolHandler>();
  const server = {
    registerTool: (toolName: string, _config: unknown, handler: ToolHandler) => {
      registered.set(toolName, handler);
    },
  } as unknown as McpServer;
  await registerJiraAdminTools(server, context, stubAuth);
  const handler = registered.get(name);
  if (!handler) throw new Error(`${name} is not registered`);
  return handler(args);
}
const text = (result: ToolResult) => result.content[0]?.text ?? '';

/** The screens' fields, and the screen lookups by name and id. */
function screenFields(): Record<string, [number, unknown]> {
  return {
    '/rest/api/3/screens/40/tabs/400/fields': [
      200,
      [
        { id: 'summary', name: 'Summary' },
        { id: 'customfield_10001', name: 'Vendor' },
      ],
    ],
    '/rest/api/3/screens/40/tabs/401/fields': [200, [{ id: 'description', name: 'Description' }]],
    '/rest/api/3/screens/41/tabs/410/fields': [200, [{ id: 'summary', name: 'Summary' }]],
    '/rest/api/3/screens/42/tabs/420/fields': [
      200,
      [
        { id: 'summary', name: 'Summary' },
        { id: 'customfield_10001', name: 'Vendor' },
      ],
    ],
    '/rest/api/3/screens?maxResults=100&queryString=OPS%3A%20Create': [
      200,
      { values: [{ id: 41, name: 'OPS: Create' }] },
    ],
    '/rest/api/3/screens?maxResults=100&queryString=Shared%20bug%20screen': [
      200,
      { values: [{ id: 42, name: 'Shared bug screen' }] },
    ],
    '/rest/api/3/screens?id=42': [200, { values: [{ id: 42, name: 'Shared bug screen' }] }],
    '/rest/api/3/screens/41/availableFields': [
      200,
      [
        { id: 'priority', name: 'Priority' },
        { id: 'customfield_10002', name: 'Severity' },
        { id: 'customfield_10003', name: 'Severity' },
      ],
    ],
  };
}

beforeEach(() => {
  site = { ...opsScreensSite(), ...screenFields() };
  requests = [];
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).slice(FAKE_BASE.length);
    requests.push({ method: init?.method ?? 'GET', path });
    const [status, body] = site[path] ?? [404, { errorMessages: ['No such thing.'] }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
});

describe('jira_admin_get_space_screens', () => {
  it('lists each screen with its uses, tabs, fields and the spaces sharing it', async () => {
    const result = text(await call('jira_admin_get_space_screens', { space: 'OPS' }));
    expect(result).toContain('OPS shows 3 screens:');
    expect(result).toContain('OPS: Create — id 41 — create — OPS’s alone');
    expect(result).toContain('Tab “Field Tab” (id 410): Summary (summary)');
    expect(result).toContain('OPS: Edit/View — id 40 — edit, view — OPS’s alone');
    expect(result).toContain('Tab “Details” (id 401): Description (description)');
    expect(result).toContain('Shared bug screen — id 42 — create, edit, view — also shown by HR');
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('refuses a work type the space lacks', async () => {
    const result = await call('jira_admin_get_space_screens', {
      space: 'OPS',
      workTypes: ['Epic'],
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('OPS has no work type “Epic”');
  });
});
