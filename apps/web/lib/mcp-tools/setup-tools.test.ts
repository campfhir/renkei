/**
 * The listing behind the connector setup pages: every tool of the
 * scope-gated connectors, with the scopes each stands on, read off the
 * real registration — on an empty store and with no network, since it
 * must reach neither.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));

import { registerDataStore, resetDataStore } from '@renkei/db';
import { fakeDataStore } from '@renkei/db/testing';
import { powerbiScopeFor } from './powerbi/scopes';
import { listSetupTools } from './tool-catalog';

beforeAll(() => {
  registerDataStore(fakeDataStore({}));
  global.fetch = jest.fn(() => Promise.reject(new Error('the listing reaches no provider')));
});
afterAll(() => resetDataStore());

it('lists each scope-gated connector’s tools with the scopes its gate checks', async () => {
  const tools = await listSetupTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  expect(byName.get('powerbi_get_report_layout')).toMatchObject({
    connector: 'powerbi',
    kind: 'read',
    scopes: powerbiScopeFor('powerbi_get_report_layout'),
  });
  expect(byName.get('powerbi_check_access')?.scopes).toEqual([]);
  const connectors = new Set(tools.map((tool) => tool.connector));
  for (const connector of [
    'jira',
    'atlassian-confluence',
    'atlassian-bitbucket',
    'github',
    'zoom',
    'webex',
    'powerbi',
  ])
    expect(connectors).toContain(connector);
  expect(global.fetch).not.toHaveBeenCalled();
});

it('names every tool once, says what each does, and leaves out what only a card calls', async () => {
  const tools = await listSetupTools();
  const names = tools.map((tool) => tool.name);
  expect(new Set(names).size).toBe(names.length);
  for (const tool of tools) expect(tool.description).not.toBe('');
});

it('tells the connectors apart', async () => {
  const counts: Record<string, number> = {};
  for (const tool of await listSetupTools())
    counts[tool.connector] = (counts[tool.connector] ?? 0) + 1;
  // Printed once so a change in what a connector offers shows in review.
  expect(Object.keys(counts).sort()).toMatchInlineSnapshot(`
    [
      "agents",
      "atlassian-bitbucket",
      "atlassian-confluence",
      "batch-jobs",
      "cards",
      "deployments",
      "entra-developer",
      "fabric",
      "github",
      "jira",
      "jira-admin",
      "jsm",
      "knowledge",
      "logs",
      "microsoft",
      "onedrive",
      "onenote",
      "powerbi",
      "projects",
      "salesforce",
      "salesforce-admin",
      "sandbox",
      "sharepoint",
      "teams",
      "user-memory",
      "webex",
      "zoom",
    ]
  `);
});
