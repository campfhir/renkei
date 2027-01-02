/**
 * A connector's audience route, on a test database: what the audience
 * control's saves store (the role ids, each once; an emptied list back to
 * everyone), what it refuses, and that a change reaches the
 * tool catalog at once. The control's own rules are
 * app/(app)/admin/connectors/[configKey]/audience-control.model.test.ts.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({ invalidateToolCatalogCache: jest.fn() }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { createInstance } from '@renkei/connector-mirth';
import { GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);
const { invalidateToolCatalogCache } = jest.requireMock<{ invalidateToolCatalogCache: jest.Mock }>(
  '@/lib/mcp-tools/tool-catalog'
);

const params = (capabilityKey: string) => ({ params: Promise.resolve({ capabilityKey }) });
const put = (capabilityKey: string, body: unknown) =>
  PUT(
    new NextRequest(`http://test.local/api/admin/connector-audience/${capabilityKey}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    params(capabilityKey)
  );
const stored = async (capabilityKey: string) =>
  (
    await GET(
      new NextRequest(`http://test.local/api/admin/connector-audience/${capabilityKey}`),
      params(capabilityKey)
    )
  ).json();

useTestDataStore();

const ENG = '00000000-0000-4000-8000-0000000000e1';
const OPS = '00000000-0000-4000-8000-0000000000e2';

beforeEach(async () => {
  jest.clearAllMocks();
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
  mockCheckAccess.mockResolvedValue({ subject: 'operator', roles: ['renkei-operator'] });
  for (const [id, name] of [
    [ENG, 'Engineering'],
    [OPS, 'Operations'],
  ]) {
    await getDataStore().roles.create({
      id,
      name,
      permissions: [],
      by: 'operator',
      at: new Date(),
    });
  }
});

describe('PUT /api/admin/connector-audience/:capabilityKey', () => {
  it('stores the roles each once, and refreshes the tool catalog', async () => {
    const response = await put('jira', { roleIds: [ENG, OPS, ENG] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ roleIds: [ENG, OPS] });
    expect(await stored('jira')).toEqual({ roleIds: [ENG, OPS] });
    expect(invalidateToolCatalogCache).toHaveBeenCalled();
  });

  it('an emptied list is everyone again', async () => {
    await put('jira', { roleIds: [ENG] });
    await put('jira', { roleIds: [] });
    expect(await stored('jira')).toEqual({ roleIds: [] });
  });

  it('one connector’s audience leaves another’s alone', async () => {
    await put('jira', { roleIds: [ENG] });
    await put('jira-admin', { roleIds: [OPS] });
    expect(await stored('jira')).toEqual({ roleIds: [ENG] });
  });

  it('refuses a role there is not, a missing list and an unknown connector', async () => {
    expect((await put('jira', { roleIds: ['00000000-0000-4000-8000-0000000000ff'] })).status).toBe(
      400
    );
    expect((await put('jira', { roleIds: ['support'] })).status).toBe(400);
    expect((await put('jira', { roleIds: [7] })).status).toBe(400);
    expect((await put('jira', {})).status).toBe(400);
    expect((await put('not-a-connector', { roleIds: [] })).status).toBe(404);
    expect(await stored('jira')).toEqual({ roleIds: [] });
  });

  it('a Mirth server is a connector of its own: its audience is saved under its key', async () => {
    const created = await createInstance({
      name: 'Integration engine',
      environment: 'prod',
      baseUrl: 'https://mirth.example:8443',
      tlsVerify: true,
      caPem: undefined,
      allowInsecureHttp: false,
      enabled: true,
    });
    if (!created.ok) throw new Error('the server was not registered');
    const key = `mirth:${created.val}`;
    expect((await put(key, { roleIds: [ENG] })).status).toBe(200);
    expect(await stored(key)).toEqual({ roleIds: [ENG] });
    // The product's own audience is another matter.
    expect(await stored('mirth')).toEqual({ roleIds: [] });
  });

  it('refuses a server nobody registered', async () => {
    expect((await put('mirth:not-registered', { roleIds: [] })).status).toBe(404);
  });

  it('is an operator’s', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await put('jira', { roleIds: [] })).status).toBe(401);
  });
});
