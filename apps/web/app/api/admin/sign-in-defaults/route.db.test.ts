/**
 * @jest-environment node
 *
 * The roles a first sign-in is given, as the route saves them: what it
 * accepts, who may set which, and what is stored.
 */

jest.mock('@/lib/access', () => ({
  ...jest.requireActual<object>('@/lib/access'),
  requirePermissions: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { getOrgSettings } from '@renkei/settings';
import { PUT } from './route';

const { requirePermissions } = jest.requireMock<{ requirePermissions: jest.Mock }>('@/lib/access');

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const signedIn = (permissions: string[], minutesAgo = 1) => ({
  subject: 'root',
  roles: [],
  permissions,
  createdAt: new Date(Date.now() - minutesAgo * 60_000),
  actor: { subject: 'root', name: null, email: null },
});
const put = (defaults: unknown) =>
  PUT(
    new NextRequest('http://test.local/api/admin/sign-in-defaults', {
      method: 'PUT',
      body: JSON.stringify({ defaults }),
    })
  );
const stored = async () => {
  const settings = await getOrgSettings();
  return settings.ok ? settings.val.signInDefaultRoles : null;
};
async function role(name: string, permissions: string[]): Promise<string> {
  const id = randomUUID();
  await getDataStore().roles.create({ id, name, permissions, by: 'root', at: NOW });
  return id;
}

beforeEach(() => {
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
  jest.clearAllMocks();
  requirePermissions.mockResolvedValue(signedIn(['*']));
});

describe('the roles a first sign-in is given', () => {
  it('are stored by way; a way given nothing is left out, and one not named stays', async () => {
    const staff = await role('Staff', ['chat.use']);
    const guest = await role('Visitor', ['projects.use']);
    expect((await put({ organization: [staff], password: [guest] })).status).toBe(200);
    expect(await stored()).toEqual({ organization: [staff], password: [guest] });
    expect((await put({ password: [], google: [guest] })).status).toBe(200);
    expect(await stored()).toEqual({ organization: [staff], google: [guest] });
  });

  it.each([
    ['a way there is not', { carrier_pigeon: [] }],
    ['a role there is not', { password: ['00000000-0000-4000-8000-00000000dead'] }],
    ['something that is no list', { password: 'staff' }],
    ['nothing', null],
  ])('refuses %s', async (_what, defaults) => {
    expect((await put(defaults)).status).toBe(400);
    expect(await stored()).toEqual({});
  });

  it('never gives Administrator to everyone who signs in', async () => {
    const admin = (await getDataStore().roles.administrator())!;
    expect((await put({ organization: [admin.id] })).status).toBe(400);
    expect(await stored()).toEqual({});
  });

  it('needs a recent sign-in', async () => {
    requirePermissions.mockResolvedValue(signedIn(['*'], 20));
    const refused = await put({ password: [] });
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe('reauthentication_required');
  });

  it('lets nobody set or take off a role that holds more than they do', async () => {
    const staff = await role('Staff', ['chat.use', 'library.use']);
    const guest = await role('Visitor', ['projects.use']);
    await put({ organization: [staff] });
    requirePermissions.mockResolvedValue(
      signedIn(['organization.people', 'organization.sign_in', 'projects.use'])
    );
    expect((await put({ password: [staff] })).status).toBe(403);
    expect((await put({ organization: [] })).status).toBe(403);
    expect((await put({ organization: [staff], password: [guest] })).status).toBe(200);
    expect(await stored()).toEqual({ organization: [staff], password: [guest] });
  });
});
