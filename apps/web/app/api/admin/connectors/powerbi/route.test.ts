/**
 * The Power BI registration's save route, on the memory store:
 * what the admin form's Save stores (the directory, the ceiling as sent,
 * on), that GET reports a stored secret as present and never its value,
 * and the fields it refuses without — kept here rather than in
 * powerbi.spec.ts, which only stages the registration through this route;
 * the form's rules are
 * app/(app)/admin/connectors/forms/app-registration-form.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));

import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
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
});
