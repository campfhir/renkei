/**
 * Reporting a problem and rating a reply, on a database of the test's own:
 * what is stored is what the person chose to send, and administrators are
 * told of a problem at once.
 */

jest.mock('@/lib/chat/route-support', () => ({
  ...jest.requireActual('@/lib/chat/route-support'),
  chatRequestContext: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/reports/activity', () => ({ recentActivityOf: jest.fn() }));
jest.mock('@/lib/chat/access', () => ({ resolveChatAccess: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { POST } from './route';
import { DELETE as UNRATE, GET as RATINGS, PUT as RATE } from './ratings/route';

const { chatRequestContext: mockContext } = jest.requireMock<{ chatRequestContext: jest.Mock }>(
  '@/lib/chat/route-support'
);
const { recentActivityOf: mockActivity } = jest.requireMock<{ recentActivityOf: jest.Mock }>(
  '@/lib/reports/activity'
);
const { resolveChatAccess: mockAccess } = jest.requireMock<{ resolveChatAccess: jest.Mock }>(
  '@/lib/chat/access'
);

const ADA = 'ada@example.com';
const ADMIN = 'grace@example.com';
const CHAT = '00000000-0000-4000-8000-00000000c001';
const LATER = new Date('2030-01-01T00:00:00.000Z');
const LINE = { at: '2026-06-01T11:50:00.000Z', level: 'error', message: 'Jira said 500' };

function request(method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  });
}

describe('reports and ratings', () => {
  useTestDataStore();

  beforeEach(async () => {
    jest.clearAllMocks();
    mockContext.mockResolvedValue({
      ok: true,
      context: {
        session: {
          id: randomUUID(),
          subject: ADA,
          roles: ['renkei-user'],
          actor: { subject: ADA, displayName: 'Ada', email: ADA, label: `Ada (${ADA})` },
        },
      },
    });
    mockActivity.mockResolvedValue([LINE]);
    mockAccess.mockResolvedValue({ role: 'owner' });
    await getDataStore().sessions.create({
      id: randomUUID(),
      subject: ADMIN,
      roles: ['renkei-operator'],
      expiresAt: LATER,
    });
  });

  it('a reported problem is stored without activity and the administrators are told', async () => {
    const response = await POST(
      request('POST', '/api/reports', { comment: 'Search is empty', page: '/chat' })
    );
    expect(response.status).toBe(201);
    const [report] = await getDataStore().reports.list({ limit: 10 });
    expect(report).toMatchObject({
      subject: ADA,
      kind: 'issue',
      comment: 'Search is empty',
      page: '/chat',
      details: {},
    });
    expect(mockActivity).not.toHaveBeenCalled();
    const told = await getDataStore().notifications.list(ADMIN, { limit: 5 });
    expect(told.map((row) => [row.kind, row.headline, row.refUrl])).toEqual([
      ['report_issue', 'Ada reported a problem', `/admin/reports?report=${report.id}`],
    ]);
  });

  it('recent activity goes with it only when the box was ticked', async () => {
    await POST(request('POST', '/api/reports', { comment: 'Broken', includeActivity: true }));
    const [report] = await getDataStore().reports.list({ limit: 10 });
    expect(report.details).toEqual({ activity: [LINE] });
  });

  it('a report is still filed when the log cannot be read', async () => {
    mockActivity.mockRejectedValue(new Error('log store away'));
    const response = await POST(
      request('POST', '/api/reports', { comment: 'Broken', includeActivity: true })
    );
    expect(response.status).toBe(201);
    expect(await getDataStore().reports.list({ limit: 10 })).toHaveLength(1);
  });

  it('a report with nothing said is refused', async () => {
    const response = await POST(request('POST', '/api/reports', { comment: ' ' }));
    expect(response.status).toBe(400);
    expect(await getDataStore().reports.list({ limit: 10 })).toHaveLength(0);
  });

  it('a rating is saved, changed, read back and taken back; nobody is told of each', async () => {
    const body = { chatId: CHAT, turnKey: 'turn-1', rating: 'down', model: 'model-a' };
    expect((await RATE(request('PUT', '/api/reports/ratings', body))).status).toBe(200);
    await RATE(
      request('PUT', '/api/reports/ratings', { ...body, rating: 'up', comment: 'Better.' })
    );
    const rows = await getDataStore().reports.list({ limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'rating', rating: 'up', comment: 'Better.' });

    const read = await RATINGS(request('GET', `/api/reports/ratings?chatId=${CHAT}`));
    expect(await read.json()).toEqual({ ratings: [{ turnKey: 'turn-1', rating: 'up' }] });
    expect(await getDataStore().notifications.list(ADMIN, { limit: 5 })).toEqual([]);

    await UNRATE(request('DELETE', `/api/reports/ratings?chatId=${CHAT}&turnKey=turn-1`));
    expect(await getDataStore().reports.list({ limit: 10 })).toHaveLength(0);
  });

  it('a reply in a chat the person cannot read is not theirs to rate', async () => {
    mockAccess.mockResolvedValue(null);
    const response = await RATE(
      request('PUT', '/api/reports/ratings', { chatId: CHAT, turnKey: 'turn-1', rating: 'down' })
    );
    expect(response.status).toBe(404);
    expect(await getDataStore().reports.list({ limit: 10 })).toHaveLength(0);
  });
});
