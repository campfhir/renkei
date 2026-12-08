/**
 * The page's three sets, without a database: what may be added, what is
 * connected, and what is shown — and the one rule that matters most, that a
 * connection somebody already has never loses its card to a preference.
 */

import type { McpServer } from '@renkei/connector-mcp';
import {
  availableEntries,
  connectedKeys,
  instanceEntries,
  mcpServerEntries,
  shownKeys,
} from './user-catalog';

const labels = (entries: { label: string }[]) => entries.map((entry) => entry.label);

describe('availableEntries', () => {
  it('offers only what the org has provisioned', () => {
    const available = availableEntries({
      enabledConfigKeys: new Set(['atlassian', 'microsoft']),
      anyShares: false,
      disabledConnectors: [],
    });
    expect(labels(available)).toEqual([
      'Jira',
      'Outlook',
      'SharePoint',
      'OneDrive',
      'Teams',
      'OneNote',
    ]);
  });

  it('never offers a Renkei surface as something to add', () => {
    const available = availableEntries({
      enabledConfigKeys: new Set(['embeddings', 'web-search', 'cards', 'agents']),
      anyShares: false,
      disabledConnectors: [],
    });
    expect(available).toEqual([]);
  });

  it('drops a connector the org switched off', () => {
    const available = availableEntries({
      enabledConfigKeys: new Set(['microsoft']),
      anyShares: false,
      disabledConnectors: ['sharepoint'],
    });
    expect(labels(available)).toEqual(['Outlook', 'OneDrive', 'Teams', 'OneNote']);
  });

  it('offers file shares when any share is registered, with no config row', () => {
    const available = availableEntries({
      enabledConfigKeys: new Set(),
      anyShares: true,
      disabledConnectors: [],
    });
    expect(labels(available)).toEqual(['File shares']);
  });

  it('lets the audience gate remove an entry', () => {
    const available = availableEntries({
      enabledConfigKeys: new Set(['zoom', 'atlassian-bitbucket']),
      anyShares: false,
      disabledConnectors: [],
      audienceAllows: (key) => key !== 'atlassian-bitbucket',
    });
    expect(labels(available)).toEqual(['Zoom']);
  });
});

describe('connectedKeys', () => {
  it('maps a grant provider to every product it backs', () => {
    // One Microsoft consent is Outlook, SharePoint, OneDrive, Teams and OneNote.
    expect([...connectedKeys(new Set(['microsoft']), false)].sort()).toEqual([
      'microsoft',
      'onedrive',
      'onenote',
      'sharepoint',
      'teams',
    ]);
  });

  it('keeps Jira and JSM on their own grants', () => {
    expect([...connectedKeys(new Set(['atlassian-jsm']), false)]).toEqual(['jsm']);
    expect([...connectedKeys(new Set(['atlassian']), false)]).toEqual(['jira']);
  });

  it('counts a share connection as file shares', () => {
    expect([...connectedKeys(new Set(), true)]).toEqual(['fileshares']);
  });
});

describe('shownKeys', () => {
  const offered = availableEntries({
    enabledConfigKeys: new Set(['atlassian', 'zoom', 'microsoft']),
    anyShares: false,
    disabledConnectors: [],
  });

  it('shows what was added plus what is connected', () => {
    expect([...shownKeys(['zoom'], new Set(['jira']), offered)].sort()).toEqual(['jira', 'zoom']);
  });

  it('keeps a card for a connection made before the person ever added it', () => {
    expect([...shownKeys([], new Set(['microsoft']), offered)]).toEqual(['microsoft']);
  });

  it('hides a card the org no longer offers, added or connected', () => {
    // The grant stays; the projection already unregistered the tools.
    expect([...shownKeys(['onbase'], new Set(['atlassian-bitbucket']), offered)]).toEqual([]);
  });
});

describe('mcpServerEntries', () => {
  const server = (overrides: Partial<McpServer> = {}): McpServer => ({
    id: 'srv-1',
    slug: 'keeper',
    name: 'Keeper Docs',
    url: 'https://keeper.example.test/mcp',
    transport: 'streamable_http',
    authMode: 'oauth',
    context: 'Policies and procedures.\nAsk for a policy by number.',
    oauth: null,
    clientId: null,
    hasClientSecret: false,
    scopes: null,
    enabled: true,
    iconUrl: null,
    hasIcon: false,
    orgAuthKind: null,
    orgAuthHeader: null,
    hasOrgCredential: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  });
  const entries = (servers: McpServer[], disabledConnectors: string[] = []) =>
    mcpServerEntries({ servers, disabledConnectors });

  it('offers a server under its own name, not as "MCP"', () => {
    expect(entries([server()])).toMatchObject([
      {
        capabilityKey: 'mcp-keeper',
        label: 'Keeper Docs',
        summary: 'Policies and procedures.',
        toolPrefix: 'keeper__*',
        grantProviders: ['mcp:srv-1'],
      },
    ]);
  });

  it('says where the tools come from when the admin wrote nothing about the server', () => {
    expect(entries([server({ context: '' })])[0]?.summary).toBe('Tools from keeper.example.test.');
  });

  it('holds no grant provider for a server nobody signs in to', () => {
    expect(entries([server({ authMode: 'none' })])[0]?.grantProviders).toEqual([]);
  });

  it('holds back a server on the organization’s credential until that credential is stored', () => {
    const shared = server({ authMode: 'org', orgAuthKind: 'bearer' });
    expect(entries([shared])).toEqual([]);
    expect(labels(entries([{ ...shared, hasOrgCredential: true }]))).toEqual(['Keeper Docs']);
  });

  it('drops a server the admin disabled, the org switched off, or the audience excludes', () => {
    expect(entries([server({ enabled: false })])).toEqual([]);
    expect(entries([server()], ['mcp-keeper'])).toEqual([]);
    expect(
      mcpServerEntries({
        servers: [server()],
        disabledConnectors: [],
        audienceAllows: (key) => key !== 'mcp-keeper',
      })
    ).toEqual([]);
  });
});

describe('a Mirth or ADManager Plus server as a connector of its own', () => {
  const instances = [
    { id: 'p1', name: 'Production', environment: 'prod' },
    { id: 't1', name: 'Test', environment: 'test' },
  ];
  const offered = (overrides: Partial<Parameters<typeof instanceEntries>[0]> = {}) =>
    instanceEntries({ product: 'mirth', instances, disabledConnectors: [], ...overrides }).map(
      (entry) => [entry.capabilityKey, entry.label]
    );

  it('each server is offered under its own key, by product and name', () => {
    expect(offered()).toEqual([
      ['mirth:p1', 'Mirth Connect · Production'],
      ['mirth:t1', 'Mirth Connect · Test'],
    ]);
  });

  it('the product itself is not offered beside them', () => {
    const keys = availableEntries({
      enabledConfigKeys: new Set(['mirth', 'admanager']),
      anyShares: false,
      disabledConnectors: [],
    }).map((entry) => entry.capabilityKey);
    expect(keys).not.toContain('mirth');
    expect(keys).not.toContain('admanager');
  });

  it('one server switched off, or outside the audience, leaves the other', () => {
    expect(offered({ disabledConnectors: ['mirth:p1'] })).toEqual([
      ['mirth:t1', 'Mirth Connect · Test'],
    ]);
    expect(offered({ audienceAllows: (key) => key !== 'mirth:t1' })).toEqual([
      ['mirth:p1', 'Mirth Connect · Production'],
    ]);
  });

  it('the product switched off takes every server with it', () => {
    expect(offered({ disabledConnectors: ['mirth'] })).toEqual([]);
  });

  it('a connected server counts as connected by its own key', () => {
    expect([...connectedKeys(new Set(), false, ['mirth:p1'])]).toEqual(['mirth:p1']);
  });
});
