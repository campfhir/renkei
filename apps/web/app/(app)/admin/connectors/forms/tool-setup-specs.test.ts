/**
 * Every registration's setup spec against the real tools: a tool that is
 * on is never asked for less than its registration gate checks, so a
 * ceiling built from the tools ticked always registers them.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));

import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { listSetupTools } from '@/lib/mcp-tools/tool-catalog';
import { TOOL_SETUP_SPECS } from './tool-setup-specs';
import { otherOptions, setupTools, type ToolSetupSpec } from './tool-setup.model';

beforeAll(() => registerDataStore(createMemoryDataStore()));
afterAll(() => resetDataStore());

async function listedFor(configKey: string) {
  const products = new Map(
    CONNECTOR_CATALOG.filter((entry) => entry.configKey === configKey).map((entry) => [
      entry.capabilityKey,
      entry.label,
    ])
  );
  return (await listSetupTools()).flatMap((tool) => {
    const product = products.get(tool.connector);
    return product === undefined ? [] : [{ ...tool, product }];
  });
}

describe.each(Object.entries<ToolSetupSpec>(TOOL_SETUP_SPECS))('%s', (configKey, spec) => {
  const short = spec.short ?? ((scope: string) => scope);

  it('has tools, and each one’s boxes carry every scope its gate checks', async () => {
    const listed = await listedFor(configKey);
    expect(listed.length).toBeGreaterThan(0);
    const always = new Set(spec.alwaysScopes.map(short));
    const tools = new Map(setupTools(listed, spec).map((tool) => [tool.name, tool]));
    for (const tool of listed) {
      const asked = new Set(tools.get(tool.name)?.scopes);
      const missing = tool.scopes
        .map(short)
        .filter((scope) => !always.has(scope) && !asked.has(scope));
      expect({ tool: tool.name, missing }).toEqual({ tool: tool.name, missing: [] });
    }
  });
});

it('lists a registration of several products by product, and one product by its capability groups', async () => {
  const microsoft = setupTools(await listedFor('microsoft'), TOOL_SETUP_SPECS.microsoft);
  expect([...new Set(microsoft.map((tool) => tool.group))].sort()).toEqual([
    'OneDrive',
    'OneNote',
    'Outlook',
    'SharePoint',
    'Teams',
  ]);
  const powerbi = setupTools(await listedFor('powerbi'), TOOL_SETUP_SPECS.powerbi);
  expect(powerbi.find((tool) => tool.name === 'powerbi_list_apps')).toMatchObject({
    group: 'Apps',
    // Apps reads reports and dashboards too, as the person's own box does.
    scopes: expect.arrayContaining(['App.Read.All', 'Report.Read.All', 'Dashboard.Read.All']),
  });
});

it('leaves under Other permissions only what widens reach or belongs to a page, never a tool’s own box', async () => {
  const others: Record<string, string[]> = {};
  for (const [configKey, spec] of Object.entries<ToolSetupSpec>(TOOL_SETUP_SPECS)) {
    const ids = otherOptions(setupTools(await listedFor(configKey), spec), spec.options).map(
      (option) => option.id
    );
    if (ids.length > 0) others[configKey] = ids;
  }
  expect(others).toMatchInlineSnapshot(`
    {
      "atlassian-bitbucket": [
        "bb-pipelines-variables",
      ],
      "atlassian-jsm": [
        "jsm-request-types",
      ],
      "github": [
        "gh-actions-config",
      ],
      "microsoft": [
        "Files.ReadWrite.All",
        "Notes.Read.All",
        "Notes.ReadWrite.All",
      ],
    }
  `);
});
