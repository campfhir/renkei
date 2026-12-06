/**
 * The Power BI registration's save route, on the memory store:
 * what the admin form's Save stores (the directory, the ceiling as sent,
 * on), that GET reports a stored secret as present and never its value,
 * and the fields it refuses without — kept here rather than in
 * powerbi.spec.ts, which only stages the registration through this route;
 * the form's rules are
 * app/(app)/admin/connectors/forms/app-registration-form.model.test.ts.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  secure: (value: unknown) => value,
}));
// Who has Power BI connected is not this test's subject: everyone does.
jest.mock('@/lib/mcp-tools/registry', () => ({
  provisionedConnectorsFor: () => ['powerbi'],
}));
jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));

import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { getOrgSettings, setOrgSettings, invalidateSettingsCache } from '@renkei/settings';
import { buildProjection } from '@/lib/mcp-tools/projection';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const DIRECTORY_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const NARROWED =
  'https://analysis.windows.net/powerbi/api/Workspace.Read.All https://analysis.windows.net/powerbi/api/Report.Read.All openid profile email offline_access';

const put = (body: unknown) =>
  PUT(
    new NextRequest('http://test.local/api/admin/connectors/powerbi', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  );
const get = async () =>
  (await GET(new NextRequest('http://test.local/api/admin/connectors/powerbi'))).json();

beforeEach(() => {
  jest.clearAllMocks();
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
  registerDataStore(createMemoryDataStore());
  mockCheckAccess.mockResolvedValue({ subject: 'operator', roles: ['renkei-operator'] });
});

afterEach(() => resetDataStore());

describe('PUT /api/admin/connectors/powerbi', () => {
  it('stores the directory and the narrowed ceiling, on; GET never shows the secret', async () => {
    const saved = await put({
      clientId: 'e2e-powerbi-client',
      directoryTenantId: DIRECTORY_ID,
      clientSecret: 'e2e-powerbi-secret',
      enabled: true,
      scopes: NARROWED,
    });
    expect(saved.status).toBe(200);

    const read = await get();
    expect(read).toMatchObject({
      configured: true,
      enabled: true,
      clientId: 'e2e-powerbi-client',
      directoryTenantId: DIRECTORY_ID,
      scopes: NARROWED,
      hasClientSecret: true,
    });
    expect(JSON.stringify(read)).not.toContain('e2e-powerbi-secret');
  });

  it('refuses a save with no directory', async () => {
    const response = await put({ clientId: 'c', clientSecret: 's', directoryTenantId: '' });
    expect(response.status).toBe(400);
    expect((await get()).configured).toBe(false);
  });

  it('a blank secret keeps the stored one; none stored refuses', async () => {
    expect(
      (await put({ clientId: 'c', directoryTenantId: DIRECTORY_ID, scopes: NARROWED })).status
    ).toBe(400);
    await put({ clientId: 'c', directoryTenantId: DIRECTORY_ID, clientSecret: 's' });
    const resaved = await put({ clientId: 'c', directoryTenantId: DIRECTORY_ID, enabled: false });
    expect(resaved.status).toBe(200);
    expect(await get()).toMatchObject({ enabled: false, hasClientSecret: true });
  });

  describe('by tool', () => {
    const registration = {
      clientId: 'c',
      directoryTenantId: DIRECTORY_ID,
      clientSecret: 's',
    };
    const P = 'https://analysis.windows.net/powerbi/api/';

    it('lists every tool with its group and the scopes it asks for, none switched off', async () => {
      const read = await get();
      expect(read.disabledTools).toEqual([]);
      expect(read.tools).toContainEqual(
        expect.objectContaining({
          name: 'powerbi_get_report_layout',
          group: 'reports',
          scopes: ['Workspace.Read.All', 'Report.Read.All', 'Report.ReadWrite.All'],
          defaultOn: true,
        })
      );
      expect(read.tools).toContainEqual(
        expect.objectContaining({ name: 'powerbi_query_semantic_model', defaultOn: false })
      );
    });

    it('stores the tools switched off and a ceiling of only what the rest ask for', async () => {
      const all: { name: string }[] = (await get()).tools;
      const keep = ['powerbi_check_access', 'powerbi_list_dashboards', 'powerbi_get_dashboard'];
      const disabledTools = all.map((tool) => tool.name).filter((name) => !keep.includes(name));
      // A ceiling sent beside the tools is not what is stored.
      const saved = await put({ ...registration, disabledTools, scopes: 'anything' });
      expect(saved.status).toBe(200);

      const read = await get();
      expect(read.scopes).toBe(
        `${P}Workspace.Read.All ${P}Dashboard.Read.All openid profile email offline_access`
      );
      expect(read.disabledTools.sort()).toEqual([...disabledTools].sort());
    });

    it('a tool switched off registers for nobody, whatever their grant', async () => {
      await put({ ...registration, disabledTools: ['powerbi_get_report_layout'] });
      const settings = await getOrgSettings();
      if (!settings.ok) throw new Error('settings unreadable');
      const projection = buildProjection({
        settings: settings.val,
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        availability: {} as Parameters<typeof buildProjection>[0]['availability'],
        roles: [],
        audience: { restrictedConnectors: [], allowedConnectors: [] },
      });
      const tool = (id: string) => ({ id, connector: 'powerbi', kind: 'read' as const });
      expect(projection.allows(tool('powerbi_get_report_layout'))).toBe(false);
      expect(projection.allows(tool('powerbi_get_report'))).toBe(true);
    });

    it('leaves other connectors’ switched-off tools alone, and drops names that are no tool', async () => {
      await setOrgSettings({ disabledTools: ['zoom_list_meetings'] });
      await put({ ...registration, disabledTools: ['powerbi_get_app', 'powerbi_made_up'] });
      invalidateSettingsCache();
      const settings = await getOrgSettings();
      expect(settings.ok && settings.val.disabledTools).toEqual([
        'zoom_list_meetings',
        'powerbi_get_app',
      ]);
    });

    it('refuses switched-off tools that are not a list of names', async () => {
      expect((await put({ ...registration, disabledTools: 'powerbi_get_app' })).status).toBe(400);
    });

    it('a save without tools stores the ceiling as sent and switches nothing off', async () => {
      await put({ ...registration, disabledTools: ['powerbi_get_app'] });
      await put({ ...registration, scopes: NARROWED });
      const read = await get();
      expect(read.scopes).toBe(NARROWED);
      expect(read.disabledTools).toEqual(['powerbi_get_app']);
    });
  });
});
