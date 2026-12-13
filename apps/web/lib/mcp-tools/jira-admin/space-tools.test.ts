/* eslint-disable @typescript-eslint/consistent-type-assertions */
/**
 * The space template tools and jira_admin_propose_space against a fake
 * Jira site and stand-in stores. What must hold: saving keeps groups and
 * never people, a template is only ever used on its own site, and
 * proposing a space reads Jira without writing to it — everything it could
 * check now (key, name, lead, members, a template's schemes) it checks
 * before saving the proposal.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
jest.mock('../common', () => ({
  // The caller's log attributes (docs/logging.md), as the real helper shapes them.
  callerFields: () => ({
    subject: 'tester',
    user: 'Tester',
    email: null,
    actor: 'Tester',
    caller: 'Tester',
    accountId: 'acct-1',
  }),
  callerAttrs: async () => ({
    subject: 'tester',
    user: 'Tester',
    email: null,
    actor: 'Tester',
    caller: 'Tester',
    accountId: 'acct-1',
  }),
  withPresentationHint: (body: string) => body,
}));
jest.mock('@renkei/crypto', () => ({ parseEncryptionKey: () => ({ ok: false }) }));
jest.mock('@renkei/provider-grants', () => ({}));
jest.mock('@/lib/atlassian-app', () => ({ getAtlassianAdminApp: jest.fn() }));
jest.mock('@renkei/settings', () => ({ getPublicBaseUrl: () => null }));
jest.mock('@/lib/jira-admin/space-templates', () => {
  const actual = jest.requireActual<typeof import('@/lib/jira-admin/space-templates')>(
    '@/lib/jira-admin/space-templates'
  );
  return {
    ...actual,
    saveSpaceTemplate: jest.fn(),
    findSpaceTemplate: jest.fn(),
    listSpaceTemplates: jest.fn(),
    deleteSpaceTemplate: jest.fn(),
  };
});

import { authedFetch } from '@renkei/delegate-client';
import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '../common';
import { registerJiraAdminTools } from './index';
import type { JiraAdminAuth } from './jira-admin-auth';
import { FAKE_BASE, opsSite } from '@/lib/jira-admin/fake-site.fixture';
import {
  documentFromSpace,
  findSpaceTemplate,
  listSpaceTemplates,
  saveSpaceTemplate,
  type SpaceTemplate,
} from '@/lib/jira-admin/space-templates';
import type { SpaceConfiguration } from '@/lib/jira-admin/space-config';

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
    // The delegate's fetcher stands in for the grant; the suite's global.fetch answers it.
    auth: authedFetch((url, init) => fetch(url, init), 'atlassian-admin:acct-1'),
  }),
};

const context = {
  subject: 'subject-1',
  origin: 'https://renkei.example',
  jiraAdminScopes: ['read:jira-user', 'read:jira-work', 'manage:jira-configuration'],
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

/** OPS as the fake site describes it, for building a template from. */
const OPS: SpaceConfiguration = {
  id: '10000',
  key: 'OPS',
  name: 'Operations',
  projectTypeKey: 'software',
  assigneeType: 'UNASSIGNED',
  category: { id: '10100', name: 'Internal' },
  lead: { accountId: 'acct-lead', displayName: 'Lee Lead' },
  schemes: {
    issueTypeScheme: { id: '11', name: 'OPS work types' },
    issueTypeScreenScheme: { id: '12', name: 'OPS screens' },
    workflowScheme: { id: '13', name: 'OPS workflows' },
    fieldConfigurationScheme: null,
    permissionScheme: { id: '15', name: 'Internal permissions' },
    notificationScheme: { id: '16', name: 'Quiet notifications' },
    issueSecurityScheme: null,
  },
  roles: [
    {
      roleId: '10002',
      roleName: 'Administrators',
      groups: [{ groupId: 'g-admins', name: 'ops-admins' }],
      users: [{ accountId: 'acct-dana', displayName: 'Dana Admin' }],
    },
    {
      roleId: '10001',
      roleName: 'Developers',
      groups: [{ groupId: 'g-users', name: 'jira-software-users' }],
      users: [],
    },
  ],
  components: [
    {
      id: '20000',
      name: 'Backend',
      description: 'Services and jobs',
      assigneeType: 'COMPONENT_LEAD',
      lead: { accountId: 'acct-dana', displayName: 'Dana Admin' },
    },
    { id: '20001', name: 'Reports', description: null, assigneeType: 'PROJECT_LEAD', lead: null },
  ],
};

function template(overrides: Partial<SpaceTemplate> = {}): SpaceTemplate {
  const now = new Date('2026-09-20T10:00:00Z');
  return {
    id: 'a0a0a0a0-1111-4222-8333-444455556666',
    cloudId: 'cloud-1',
    siteUrl: 'https://acme.atlassian.net',
    name: 'Ops standard',
    description: 'How operations spaces are set up',
    sourceSpaceKey: 'OPS',
    document: documentFromSpace(OPS),
    createdBy: 'subject-1',
    updatedBy: 'subject-1',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

beforeEach(() => {
  jest.mocked(saveSpaceTemplate).mockReset();
  jest.mocked(findSpaceTemplate).mockReset();
  jest.mocked(listSpaceTemplates).mockReset();

  site = {
    ...opsSite(),
    // A template's schemes, still on the site.
    '/rest/api/3/issuetypescheme?id=11': [200, { values: [{ id: '11' }] }],
    '/rest/api/3/issuetypescreenscheme?id=12': [200, { values: [{ id: '12' }] }],
    '/rest/api/3/workflowscheme/13': [200, { id: 13 }],
    '/rest/api/3/permissionscheme/15': [200, { id: 15 }],
    '/rest/api/3/notificationscheme/16': [200, { id: 16 }],
    '/rest/api/3/workflowscheme/13/projectUsages?maxResults=50': [
      200,
      { projects: { values: [{ id: '10000' }, { id: '10005' }] } },
    ],
    // The new key and name are free.
    '/rest/api/3/projectvalidate/key?key=FIN': [200, { errorMessages: [], errors: {} }],
    '/rest/api/3/project/search?maxResults=50&query=Finance': [200, { values: [] }],
    // People.
    '/rest/api/3/user/search?query=dana%40acme.com&maxResults=50': [
      200,
      [{ accountId: 'acct-dana', displayName: 'Dana Admin', emailAddress: 'dana@acme.com' }],
    ],
    '/rest/api/3/user/search?query=sam%40acme.com&maxResults=50': [
      200,
      [{ accountId: 'acct-sam', displayName: 'Sam Dev', emailAddress: 'sam@acme.com' }],
    ],
    '/rest/api/3/group/bulk?groupName=finance-team&maxResults=10': [
      200,
      { values: [{ groupId: 'g-fin', name: 'finance-team' }] },
    ],
    '/rest/api/3/role': [
      200,
      [
        { id: 10002, name: 'Administrators' },
        { id: 10001, name: 'Developers' },
        { id: 10003, name: 'Viewers' },
      ],
    ],
  };
  requests = [];
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).slice(FAKE_BASE.length);
    requests.push({ method: init?.method ?? 'GET', path });
    const [status, body] = site[path] ?? [404, { errorMessages: ['No such thing.'] }];
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
});

describe('jira_admin_save_space_template', () => {
  it('saves the schemes and role groups, says who was left out, and writes nothing to Jira', async () => {
    jest.mocked(saveSpaceTemplate).mockImplementation(async (input) => ({
      ok: true,
      replaced: false,
      template: template({ name: input.name, document: input.document }),
    }));

    const result = await call('jira_admin_save_space_template', {
      space: 'ops',
      name: 'Ops standard',
    });

    expect(result.isError).toBeUndefined();
    const input = jest.mocked(saveSpaceTemplate).mock.calls[0]?.[0];
    expect(input).toMatchObject({
      cloudId: 'cloud-1',
      sourceSpaceKey: 'OPS',
      subject: 'subject-1',
      overwrite: false,
      document: documentFromSpace(OPS),
    });
    expect(JSON.stringify(input?.document)).not.toContain('acct-dana');
    expect(text(result)).toContain('Saved the template “Ops standard” from OPS');
    expect(text(result)).toContain('Workflows: “OPS workflows” (id 13)');
    expect(text(result)).toContain('1 person in OPS’s roles was not saved');
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
  });

  it('refuses to replace a template unless asked to overwrite', async () => {
    jest.mocked(saveSpaceTemplate).mockResolvedValue({ ok: false, reason: 'exists' });
    const result = await call('jira_admin_save_space_template', {
      space: 'OPS',
      name: 'Ops standard',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/already exists\. Pass overwrite: true/);
  });
});

describe('jira_admin_list_space_templates and jira_admin_compare_space_to_template', () => {
  it('lists templates, marking one saved from another site', async () => {
    jest
      .mocked(listSpaceTemplates)
      .mockResolvedValue([
        template(),
        template({ id: 'b1', name: 'Legacy', cloudId: 'cloud-2', sourceSpaceKey: 'OLD' }),
      ]);
    const result = text(await call('jira_admin_list_space_templates'));
    expect(result).toContain(
      '• Ops standard — software, from OPS — How operations spaces are set up'
    );
    expect(result).toContain(
      '• Legacy — software, from OLD — How operations spaces are set up — another Jira site, not usable here'
    );
  });

  it('reports a space that matches its template, and one that drifted', async () => {
    jest.mocked(findSpaceTemplate).mockResolvedValue(template());
    expect(
      text(
        await call('jira_admin_compare_space_to_template', {
          space: 'OPS',
          template: 'Ops standard',
        })
      )
    ).toMatch(/^OPS matches the template “Ops standard”/);

    site['/rest/api/3/workflowscheme/project?projectId=10000'] = [
      200,
      { values: [{ workflowScheme: { id: '99', name: 'Finance workflows' } }] },
    ];
    const drifted = text(
      await call('jira_admin_compare_space_to_template', { space: 'OPS', template: 'Ops standard' })
    );
    expect(drifted).toBe(
      'OPS differs from the template “Ops standard” in 1 way:\n' +
        '• Workflows: the template has “OPS workflows”, OPS has “Finance workflows”.'
    );
  });

  it('will not compare against a template from another site', async () => {
    jest.mocked(findSpaceTemplate).mockResolvedValue(template({ cloudId: 'cloud-2' }));
    const result = await call('jira_admin_compare_space_to_template', {
      space: 'OPS',
      template: 'Ops standard',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/saved from another Jira site/);
  });
});
