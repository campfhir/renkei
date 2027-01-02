/**
 * @jest-environment node
 *
 * The routes that change roles and who holds them, on a database of the
 * test's own: who may, what is accepted, and what is audited. What a role
 * may be, and what a change does to open sessions, is lib/roles.db.test.ts.
 */

jest.mock('@/lib/access', () => ({
  ...jest.requireActual<object>('@/lib/access'),
  requirePermissions: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/mcp-tools/tool-catalog', () => ({ invalidateToolCatalogCache: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { useTestDataStore } from '@renkei/db/testing';
import { PUT as putPerson } from '../access/[subject]/route';
import { PUT as putConnector } from './[roleId]/connectors/route';
import { PUT as putMember } from './[roleId]/people/route';
import { PUT as putLimits } from './[roleId]/token-limits/route';
import { DELETE, PUT } from './[roleId]/route';
import { GET, POST } from './route';

const { requirePermissions } = jest.requireMock<{ requirePermissions: jest.Mock }>('@/lib/access');
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const json = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://test.local${path}`, { method, body: JSON.stringify(body) });
const post = (body: unknown) => POST(json('POST', '/api/admin/roles', body));
const put = (roleId: string, body: unknown) =>
  PUT(json('PUT', `/api/admin/roles/${roleId}`, body), { params: Promise.resolve({ roleId }) });
const remove = (roleId: string) =>
  DELETE(json('DELETE', `/api/admin/roles/${roleId}`), { params: Promise.resolve({ roleId }) });
const offer = (roleId: string, capabilityKey: string, offered: boolean) =>
  putConnector(json('PUT', `/api/admin/roles/${roleId}/connectors`, { capabilityKey, offered }), {
    params: Promise.resolve({ roleId }),
  });
const give = (subject: string, body: unknown) =>
  putPerson(json('PUT', `/api/admin/access/${subject}`, body), {
    params: Promise.resolve({ subject }),
  });

const administrator = (signedInMinutesAgo = 1) => ({
  subject: 'root',
  roles: ['renkei-operator'],
  permissions: ['*'],
  createdAt: new Date(Date.now() - signedInMinutesAgo * 60_000),
  actor: { subject: 'root', name: null, email: null },
});

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  requirePermissions.mockResolvedValue(administrator());
});

const holding = (permissions: string[]) => ({ ...administrator(), permissions });

async function named(name: string, permissions: string[]): Promise<string> {
  const response = await post({ name, permissions });
  return (await response.json()).role.id;
}

async function guestRole(): Promise<string> {
  const response = await post({ name: 'Project guest', permissions: ['projects.use'] });
  return (await response.json()).role.id;
}

describe('the organization’s roles', () => {
  it('lists Administrator, then the others by name, with how many people hold each', async () => {
    const guest = await guestRole();
    await give('bob', { roleIds: [guest], external: false });
    const { roles } = await (await GET()).json();
    expect(
      roles.map((role: { name: string; holders: number }) => [role.name, role.holders])
    ).toEqual([
      ['Administrator', 0],
      ['Guest', 0],
      ['Project guest', 1],
      ['User', 0],
    ]);
  });

  it('asks for the permission to look after people and roles', async () => {
    await GET();
    expect(requirePermissions).toHaveBeenCalledWith(['organization.people']);
    requirePermissions.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await post({ name: 'x', permissions: [] })).status).toBe(401);
  });

  it('makes a role and audits it', async () => {
    const response = await post({ name: 'Reader', permissions: ['library.use'] });
    expect(response.status).toBe(200);
    expect((await response.json()).role).toMatchObject({ name: 'Reader', builtin: null });
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'role.saved', targetLabel: 'Reader' })
    );
  });

  it.each([
    ['no name', { permissions: [] }, 400],
    ['a permission there is not', { name: 'Odd', permissions: ['projects.delete'] }, 400],
    ['a name another role has', { name: 'User', permissions: [] }, 409],
  ])('refuses %s', async (_what, body, status) => {
    expect((await post(body)).status).toBe(status);
  });

  it('changes a role, and refuses to change Administrator', async () => {
    const guest = await guestRole();
    const changed = await put(guest, {
      name: 'Visitor',
      permissions: ['projects.use', 'library.use'],
    });
    expect((await changed.json()).role).toMatchObject({ name: 'Visitor' });
    const admin = (await getDataStore().roles.administrator())!;
    expect((await put(admin.id, { name: 'Administrator', permissions: [] })).status).toBe(400);
  });

  it('removes a role, but never Administrator', async () => {
    const guest = await guestRole();
    expect((await remove(guest)).status).toBe(200);
    expect(await getDataStore().roles.get(guest)).toBeNull();
    const admin = (await getDataStore().roles.administrator())!;
    expect((await remove(admin.id)).status).toBe(400);
    expect((await remove('00000000-0000-4000-8000-00000000dead')).status).toBe(404);
  });

  it('needs a recent sign-in for any change', async () => {
    const guest = await guestRole();
    requirePermissions.mockResolvedValue(administrator(20));
    for (const response of [
      await post({ name: 'Late', permissions: [] }),
      await put(guest, { name: 'Late', permissions: [] }),
      await remove(guest),
      await give('bob', { roleIds: [guest], external: false }),
    ]) {
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('reauthentication_required');
    }
    expect((await getDataStore().roles.get(guest))?.name).toBe('Project guest');
  });
});

describe('a person’s roles', () => {
  it('gives the roles named, in place of the ones given before, and audits it', async () => {
    const guest = await guestRole();
    const reader = await named('Reader', ['library.use']);
    await give('bob', { roleIds: [reader], external: false });
    expect((await give('bob', { roleIds: [guest], external: false })).status).toBe(200);
    expect(await getDataStore().roles.permissionsOf('bob')).toEqual(['projects.use']);
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'access.changed',
        details: { subject: 'bob', roles: ['Project guest'], permissions: [], external: false },
      })
    );
  });

  it('gives permissions of the person’s own, added to their roles; left out, they stay', async () => {
    const guest = await guestRole();
    const roles = getDataStore().roles;
    const given = await give('bob', {
      roleIds: [guest],
      permissions: ['project.risks', 'chat.use'],
      external: false,
    });
    expect(given.status).toBe(200);
    expect(await roles.personPermissions('bob')).toEqual(['chat.use', 'project.risks']);
    expect(await roles.permissionsOf('bob')).toEqual(['chat.use', 'project.risks', 'projects.use']);
    await give('bob', { roleIds: [], external: false });
    expect(await roles.permissionsOf('bob')).toEqual(['chat.use', 'project.risks']);
    await give('bob', { roleIds: [], permissions: [], external: false });
    expect(await roles.permissionsOf('bob')).toEqual([]);
  });

  it('refuses a permission there is not, and everything at once', async () => {
    for (const permissions of [['projects.delete'], ['*'], 'chat.use']) {
      expect((await give('bob', { roleIds: [], permissions, external: false })).status).toBe(400);
    }
    expect(await getDataStore().roles.personPermissions('bob')).toEqual([]);
  });

  it('marks a person as external, which gives them nothing', async () => {
    const identities = getDataStore().identities;
    await identities.upsert({
      subject: 'bob',
      email: 'b@x.test',
      displayName: null,
      idpGroups: [],
    });
    await give('bob', { roleIds: [], external: true });
    expect(await identities.externalSubjects()).toEqual(['bob']);
    expect(await getDataStore().roles.permissionsOf('bob')).toEqual([]);
  });

  it.each([
    ['a role there is not', { roleIds: ['00000000-0000-4000-8000-00000000dead'], external: false }],
    ['no word on external', { roleIds: [] }],
    ['no body', null],
  ])('refuses %s, and gives nothing', async (_what, body) => {
    expect((await give('bob', body)).status).toBe(400);
    expect(await getDataStore().roles.ofPerson('bob')).toEqual([]);
  });

  it('is never one’s own to change', async () => {
    expect((await give('root', { roleIds: [], external: false })).status).toBe(400);
  });
});

describe('someone who looks after people but is no administrator', () => {
  const keeper = ['organization.people', 'projects.use', 'project.risks'];
  beforeEach(() => requirePermissions.mockResolvedValue(holding(keeper)));

  it('gives and takes what they hold themselves', async () => {
    const guest = await guestRole();
    expect((await give('bob', { roleIds: [guest], external: false })).status).toBe(200);
    const own = await give('bob', {
      roleIds: [guest],
      permissions: ['project.risks'],
      external: false,
    });
    expect(own.status).toBe(200);
    expect((await give('bob', { roleIds: [], permissions: [], external: false })).status).toBe(200);
  });

  it('cannot make an administrator, or give a role or permission beyond their own', async () => {
    const admin = (await getDataStore().roles.administrator())!;
    requirePermissions.mockResolvedValue(administrator());
    const reader = await named('Reader', ['library.use']);
    requirePermissions.mockResolvedValue(holding(keeper));
    for (const body of [
      { roleIds: [admin.id], external: false },
      { roleIds: [reader], external: false },
      { roleIds: [], permissions: ['chat.use'], external: false },
    ]) {
      expect((await give('bob', body)).status).toBe(403);
    }
    expect(await getDataStore().roles.permissionsOf('bob')).toEqual([]);
    expect((await post({ name: 'More', permissions: ['chat.use'] })).status).toBe(403);
    expect((await put(reader, { name: 'Reader', permissions: [] })).status).toBe(403);
    expect((await remove(reader)).status).toBe(403);
  });

  it('cannot take from someone what is beyond their own, but leaves it where it is', async () => {
    requirePermissions.mockResolvedValue(administrator());
    const reader = await named('Reader', ['library.use']);
    const guest = await guestRole();
    await give('bob', { roleIds: [reader], external: false });
    requirePermissions.mockResolvedValue(holding(keeper));
    expect((await give('bob', { roleIds: [], external: false })).status).toBe(403);
    expect((await give('bob', { roleIds: [reader, guest], external: false })).status).toBe(200);
    expect(await getDataStore().roles.permissionsOf('bob')).toEqual([
      'library.use',
      'projects.use',
    ]);
  });
});

describe('the last administrator', () => {
  it('keeps the role until another holds it', async () => {
    const roles = getDataStore().roles;
    const admin = (await roles.administrator())!;
    await give('ann', { roleIds: [admin.id], external: false });
    expect((await give('ann', { roleIds: [], external: false })).status).toBe(409);
    expect(await roles.holders(admin.id)).toEqual(['ann']);
    await give('bob', { roleIds: [admin.id], external: false });
    expect((await give('ann', { roleIds: [], external: false })).status).toBe(200);
    expect(await roles.holders(admin.id)).toEqual(['bob']);
  });
});

describe('a role’s connectors', () => {
  const audienceOf = async (capabilityKey: string) => {
    const settings = await getOrgSettings();
    return settings.ok ? (settings.val.connectorAudiences[capabilityKey] ?? []) : null;
  };
  const made = async (name: string): Promise<string> => {
    const body: { role: { id: string } } = await (await post({ name, permissions: [] })).json();
    return body.role.id;
  };

  beforeEach(() => {
    process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
    requirePermissions.mockResolvedValue(administrator());
  });

  it('a tick names the role for the connector, beside the roles already named', async () => {
    const support = await made('Support');
    const sales = await made('Sales');
    expect((await offer(support, 'jira', true)).status).toBe(200);
    const second = await offer(sales, 'jira', true);
    expect(await second.json()).toEqual({ capabilityKey: 'jira', roleIds: [support, sales] });
    expect(await audienceOf('jira')).toEqual([support, sales]);
  });

  it('taking the last role off gives the connector back to everyone', async () => {
    const support = await made('Support');
    await offer(support, 'jira', true);
    expect(await (await offer(support, 'jira', false)).json()).toEqual({
      capabilityKey: 'jira',
      roleIds: [],
    });
    expect(await audienceOf('jira')).toEqual([]);
  });

  it('refuses a connector or a role there is not, and a stale sign-in', async () => {
    const support = await made('Support');
    expect((await offer(support, 'not-a-connector', true)).status).toBe(404);
    expect((await offer('00000000-0000-4000-8000-0000000000ff', 'jira', true)).status).toBe(404);
    requirePermissions.mockResolvedValue(administrator(20));
    expect((await offer(support, 'jira', true)).status).toBe(403);
    expect(await audienceOf('jira')).toEqual([]);
  });

  it('a role a connector is restricted to is not removed until it is taken off', async () => {
    const support = await made('Support');
    await offer(support, 'jira', true);
    const refused = await remove(support);
    expect(refused.status).toBe(409);
    expect(await audienceOf('jira')).toEqual([support]);
    await offer(support, 'jira', false);
    expect((await remove(support)).status).toBe(200);
  });
});

describe('a role’s people', () => {
  const member = (roleId: string, subject: string | string[], held: boolean) =>
    putMember(
      json('PUT', `/api/admin/roles/${roleId}/people`, { subjects: [subject].flat(), held }),
      {
        params: Promise.resolve({ roleId }),
      }
    );
  const made = async (name: string): Promise<string> => {
    const body: { role: { id: string } } = await (await post({ name, permissions: [] })).json();
    return body.role.id;
  };
  const rolesOf = async (subject: string) =>
    (await getDataStore().roles.ofPerson(subject)).map((row) => row.roleId).sort();

  beforeEach(async () => {
    requirePermissions.mockResolvedValue(administrator());
    await getDataStore().identities.upsert({
      subject: 'ada',
      email: 'ada@example.com',
      displayName: 'Ada',
      idpGroups: [],
    });
  });

  it('gives one role and leaves the person’s others; taking it back leaves them too', async () => {
    const support = await made('Support');
    const sales = await made('Sales');
    expect((await member(support, 'ada', true)).status).toBe(200);
    expect((await member(sales, 'ada', true)).status).toBe(200);
    expect(await rolesOf('ada')).toEqual([sales, support].sort());
    expect((await member(support, 'ada', false)).status).toBe(200);
    expect(await rolesOf('ada')).toEqual([sales]);
  });

  it('gives several people the role at once; someone no longer here is skipped and named', async () => {
    const support = await made('Support');
    await getDataStore().identities.upsert({
      subject: 'bo',
      email: 'bo@example.com',
      displayName: 'Bo',
      idpGroups: [],
    });
    const answer = await member(support, ['ada', 'nobody', 'bo'], true);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ success: true, changed: 2, skipped: ['nobody'] });
    expect(await rolesOf('ada')).toEqual([support]);
    expect(await rolesOf('bo')).toEqual([support]);
    const told = await getDataStore().notifications.list('root', { limit: 5 });
    expect(told.map((row) => row.headline)).toEqual([
      '1 person is no longer here and was not given the role "Support"',
    ]);
    expect((await member(support, [], true)).status).toBe(400);
  });

  it('refuses one’s own, a role there is not, and a stale sign-in', async () => {
    const support = await made('Support');
    expect((await member(support, 'root', true)).status).toBe(400);
    expect((await member('not-a-role', 'ada', true)).status).toBe(404);
    requirePermissions.mockResolvedValue(administrator(20));
    expect((await member(support, 'ada', true)).status).toBe(403);
    expect(await rolesOf('ada')).toEqual([]);
  });
});

describe('a role’s token limits', () => {
  const limit = (roleId: string, body: unknown) =>
    putLimits(json('PUT', `/api/admin/roles/${roleId}/token-limits`, body), {
      params: Promise.resolve({ roleId }),
    });
  const made = async (name: string): Promise<string> => {
    const body: { role: { id: string } } = await (await post({ name, permissions: [] })).json();
    return body.role.id;
  };

  beforeEach(() => requirePermissions.mockResolvedValue(administrator()));

  it('are saved for the week and the month, either as none, and audited', async () => {
    const guest = await made('Guests');
    const saved = await limit(guest, { weekly: 2_000_000, monthly: null });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ limits: { weekly: 2_000_000, monthly: null } });
    expect(await getDataStore().roles.get(guest)).toMatchObject({
      tokenLimitWeekly: 2_000_000,
      tokenLimitMonthly: null,
    });
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'token_limits.updated', targetKind: 'role' })
    );
  });

  it('refuse an amount that is not one, a month below the week, no such role, a stale sign-in', async () => {
    const guest = await made('Guests');
    expect((await limit(guest, { weekly: 0, monthly: null })).status).toBe(400);
    expect((await limit(guest, { weekly: '2M', monthly: null })).status).toBe(400);
    expect((await limit(guest, { weekly: 5 })).status).toBe(400);
    expect((await limit(guest, { weekly: 500, monthly: 100 })).status).toBe(400);
    expect((await limit('not-a-role', { weekly: 5, monthly: null })).status).toBe(404);
    requirePermissions.mockResolvedValue(administrator(20));
    expect((await limit(guest, { weekly: 5, monthly: null })).status).toBe(403);
    expect(await getDataStore().roles.get(guest)).toMatchObject({ tokenLimitWeekly: null });
  });
});
