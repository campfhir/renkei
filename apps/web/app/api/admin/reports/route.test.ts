/** Organization › Reports' route: administrators read and remove; nobody else. */

jest.mock('@/lib/access', () => ({
  ...jest.requireActual('@/lib/access'),
  checkAccess: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { DELETE, GET } from './route';

const { checkAccess: mockAccess } = jest.requireMock<{ checkAccess: jest.Mock }>('@/lib/access');
const ADMIN = 'grace@example.com';

function asAdmin(): void {
  mockAccess.mockResolvedValue({
    subject: ADMIN,
    roles: ['renkei-operator'],
    actor: { subject: ADMIN, displayName: 'Grace', email: ADMIN, label: `Grace (${ADMIN})` },
  });
}

const list = () => GET(new NextRequest('http://localhost/api/admin/reports'));
const remove = (ids: unknown) =>
  DELETE(
    new NextRequest('http://localhost/api/admin/reports', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
      headers: { 'Content-Type': 'application/json' },
    })
  );

describe('/api/admin/reports', () => {
  useTestDataStore();

  beforeEach(() => mockAccess.mockReset());

  it('is closed to anyone who is not an administrator', async () => {
    mockAccess.mockResolvedValue(null);
    expect((await list()).status).toBe(401);
    expect((await remove(['00000000-0000-4000-8000-000000000001'])).status).toBe(401);
  });

  it('lists what was reported with who sent it, and removes what is named', async () => {
    asAdmin();
    const filed = await getDataStore().reports.fileIssue({
      subject: 'ada@example.com',
      comment: 'Search is empty',
      page: '/chat',
      chatId: null,
      details: {},
    });
    const body: { reports: { id: string; comment: string; reporter: string }[] } = await (
      await list()
    ).json();
    expect(body.reports).toHaveLength(1);
    expect(body.reports[0]).toMatchObject({ id: filed.id, comment: 'Search is empty' });

    expect((await remove(['not-an-id'])).status).toBe(400);
    expect(await (await remove([filed.id])).json()).toEqual({ removed: 1 });
    expect(await getDataStore().reports.list({ limit: 10 })).toHaveLength(0);
  });
});
