/**
 * @jest-environment node
 *
 * Giving a person roles and areas, on a database of the test's own: who
 * may, what is accepted, and that it is the person's from then on.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
  ROLE_USER: 'renkei-user',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { accessAtSignIn } from '@/lib/person-access';
import { PUT } from './route';

const { checkAccess } = jest.requireMock<{ checkAccess: jest.Mock }>('@/lib/access');
const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);

const put = (subject: string, body: unknown) =>
  PUT(
    new NextRequest(`http://test.local/api/admin/access/${subject}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ subject }) }
  );
const administrator = (signedInMinutesAgo = 1) => ({
  subject: 'root',
  roles: ['renkei-operator'],
  areas: null,
  createdAt: new Date(Date.now() - signedInMinutesAgo * 60_000),
  actor: { subject: 'root', name: null, email: null },
});

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  checkAccess.mockResolvedValue(administrator());
});

describe('PUT /api/admin/access/[subject]', () => {
  it('makes someone an administrator whichever way they sign in, and audits it', async () => {
    const response = await put('ann', { roles: ['renkei-user', 'renkei-operator'], areas: null });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      roles: ['renkei-user', 'renkei-operator'],
      areas: null,
    });
    expect((await accessAtSignIn('ann', new Date())).roles).toContain('renkei-operator');
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'access.changed', actorSubject: 'root' })
    );
  });

  it('keeps someone to the areas named', async () => {
    const response = await put('bob', { roles: ['renkei-user'], areas: ['projects'] });
    expect(await response.json()).toEqual({ roles: ['renkei-user'], areas: ['projects'] });
    expect((await getDataStore().personAccess.get('bob'))?.updatedBy).toBe('root');
  });

  it.each([
    ['a role there is not', { roles: ['owner'], areas: null }],
    ['an area there is not', { roles: [], areas: ['everything'] }],
    ['the Organization area, which comes with the role', { roles: [], areas: ['admin'] }],
    ['no areas said', { roles: [] }],
    ['no body', null],
  ])('refuses %s, and gives nothing', async (_what, body) => {
    expect((await put('bob', body)).status).toBe(400);
    expect(await getDataStore().personAccess.get('bob')).toBeNull();
  });

  it('is an administrator’s to do', async () => {
    checkAccess.mockResolvedValue(null);
    expect((await put('bob', { roles: [], areas: null })).status).toBe(401);
  });

  it('needs a recent sign-in', async () => {
    checkAccess.mockResolvedValue(administrator(20));
    const response = await put('bob', { roles: ['renkei-operator'], areas: null });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('reauthentication_required');
    expect(await getDataStore().personAccess.get('bob')).toBeNull();
  });

  it('is never one’s own to change, nor the super admin’s', async () => {
    expect((await put('root', { roles: [], areas: null })).status).toBe(400);
    expect((await put('renkei%3Asuper-admin', { roles: [], areas: null })).status).toBe(400);
  });
});
