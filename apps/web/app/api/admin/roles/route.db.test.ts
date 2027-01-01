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

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { PUT as putPerson } from '../access/[subject]/route';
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

async function guestRole(): Promise<string> {
  const response = await post({ name: 'Project guest', permissions: ['projects.use'] });
  return (await response.json()).role.id;
}

describe('the organization’s roles', () => {
  it('lists the built-in roles, then the others, with how many people hold each', async () => {
    const guest = await guestRole();
    await give('bob', { roleIds: [guest], external: false });
    const { roles } = await (await GET()).json();
    expect(
      roles.map((role: { name: string; holders: number }) => [role.name, role.holders])
    ).toEqual([
      ['Administrator', 0],
      ['Guest', 0],
      ['User', 0],
      ['Project guest', 1],
    ]);
  });

  it('asks for the permission to manage the organization', async () => {
    await GET();
    expect(requirePermissions).toHaveBeenCalledWith(['organization.manage']);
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
    const admin = (await getDataStore().roles.builtin('administrator'))!;
    expect((await put(admin.id, { name: 'Administrator', permissions: [] })).status).toBe(400);
  });

  it('removes a role someone made, and keeps a built-in one', async () => {
    const guest = await guestRole();
    expect((await remove(guest)).status).toBe(200);
    expect(await getDataStore().roles.get(guest)).toBeNull();
    const user = (await getDataStore().roles.builtin('user'))!;
    expect((await remove(user.id)).status).toBe(400);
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
    const user = (await getDataStore().roles.builtin('user'))!;
    await give('bob', { roleIds: [user.id], external: false });
    expect((await give('bob', { roleIds: [guest], external: false })).status).toBe(200);
    expect(await getDataStore().roles.permissionsOf('bob')).toEqual(['projects.use']);
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'access.changed',
        details: { subject: 'bob', roles: ['Project guest'], external: false },
      })
    );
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
