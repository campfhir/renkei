/**
 * A registration's tools for its setup page, on the memory store: what is
 * listed, that switching tools off stores exactly this registration's
 * names where the capability projection reads them, and what is refused.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
// Who has Zoom connected is not this test's subject: everyone does.
jest.mock('@/lib/mcp-tools/registry', () => ({
  ...jest.requireActual('@/lib/mcp-tools/registry'),
  provisionedConnectorsFor: () => ['zoom'],
}));
jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));

import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { getOrgSettings, setOrgSettings, invalidateSettingsCache } from '@renkei/settings';
import { buildProjection } from '@/lib/mcp-tools/projection';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const params = (configKey: string) => ({ params: Promise.resolve({ configKey }) });
const url = (configKey: string) => `http://test.local/api/admin/connector-tools/${configKey}`;
const get = (configKey: string) => GET(new NextRequest(url(configKey)), params(configKey));
const put = (configKey: string, body: unknown) =>
  PUT(
    new NextRequest(url(configKey), { method: 'PUT', body: JSON.stringify(body) }),
    params(configKey)
  );
async function storedOff(): Promise<string[]> {
  invalidateSettingsCache();
  const settings = await getOrgSettings();
  if (!settings.ok) throw new Error('settings unreadable');
  return settings.val.disabledTools;
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
  registerDataStore(createMemoryDataStore());
  mockCheckAccess.mockResolvedValue({ subject: 'operator', roles: ['renkei-operator'] });
});
afterEach(() => resetDataStore());

describe('GET /api/admin/connector-tools/<registration>', () => {
  it('lists the registration’s tools with what each does and the scopes its gate checks', async () => {
    const body = await (await get('zoom')).json();
    const names: string[] = body.tools.map((tool: { name: string }) => tool.name);
    expect(names.length).toBeGreaterThan(5);
    expect(names.every((name) => name.startsWith('zoom_'))).toBe(true);
    for (const tool of body.tools) {
      expect(tool).toMatchObject({ product: 'Zoom', description: expect.any(String) });
      expect(Array.isArray(tool.scopes)).toBe(true);
    }
    expect(body.disabledTools).toEqual([]);
  });

  it('names the product of each tool where one registration provisions several', async () => {
    const body = await (await get('microsoft')).json();
    const products = new Set(body.tools.map((tool: { product: string }) => tool.product));
    expect([...products].sort()).toEqual(['OneDrive', 'OneNote', 'Outlook', 'SharePoint', 'Teams']);
  });

  it('shows only this registration’s switched-off tools', async () => {
    await setOrgSettings({ disabledTools: ['zoom_summary', 'powerbi_get_app'] });
    expect((await (await get('zoom')).json()).disabledTools).toEqual(['zoom_summary']);
  });

  it('is for operators, and for registrations there are', async () => {
    expect((await get('no-such-connector')).status).toBe(404);
    mockCheckAccess.mockResolvedValue(null);
    expect((await get('zoom')).status).toBe(401);
    expect((await put('zoom', { disabledTools: [] })).status).toBe(401);
  });
});

describe('PUT /api/admin/connector-tools/<registration>', () => {
  it('a tool switched off registers for nobody, whatever their grant', async () => {
    expect((await put('zoom', { disabledTools: ['zoom_summary'] })).status).toBe(200);
    const settings = await getOrgSettings();
    if (!settings.ok) throw new Error('settings unreadable');
    const projection = buildProjection({
      settings: settings.val,
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      availability: {} as Parameters<typeof buildProjection>[0]['availability'],
      roles: [],
      audience: { restrictedConnectors: [], allowedConnectors: [] },
    });
    const tool = (id: string) => ({ id, connector: 'zoom', kind: 'read' as const });
    expect(projection.allows(tool('zoom_summary'))).toBe(false);
    expect(projection.allows(tool('zoom_list_meetings'))).toBe(true);
  });

  it('replaces this registration’s switched-off tools and leaves every other’s alone', async () => {
    await setOrgSettings({ disabledTools: ['powerbi_get_app', 'zoom_summary'] });
    const saved = await put('zoom', {
      disabledTools: ['zoom_list_meetings', 'powerbi_get_report'],
    });
    // A name that is no tool of Zoom's switches nothing off from here.
    expect(await saved.json()).toEqual({ disabledTools: ['zoom_list_meetings'] });
    expect(await storedOff()).toEqual(['powerbi_get_app', 'zoom_list_meetings']);
    await put('zoom', { disabledTools: [] });
    expect(await storedOff()).toEqual(['powerbi_get_app']);
  });

  it('refuses what is not a list of names, and changes nothing', async () => {
    await setOrgSettings({ disabledTools: ['zoom_summary'] });
    expect((await put('zoom', { disabledTools: 'zoom_summary' })).status).toBe(400);
    expect((await put('zoom', {})).status).toBe(400);
    expect((await put('no-such-connector', { disabledTools: [] })).status).toBe(404);
    expect(await storedOff()).toEqual(['zoom_summary']);
  });
});
