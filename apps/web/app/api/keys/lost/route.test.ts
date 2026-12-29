/**
 * "I lost my key": the caller's own key goes, only on a recent sign-in,
 * and their sessions end with it so the next sign-in makes a new one.
 */

jest.mock('@/lib/chat/route-support', () => ({
  ...jest.requireActual('@/lib/chat/route-support'),
  chatRequestContext: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@renkei/delegate-client', () => {
  const shredUserKey = jest.fn();
  return { delegateClient: () => ({ shredUserKey }), __shredUserKey: shredUserKey };
});

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { POST } from './route';

const { chatRequestContext: mockContext } = jest.requireMock<{ chatRequestContext: jest.Mock }>(
  '@/lib/chat/route-support'
);
const { recordAuditEvent: mockAudit } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);
const { __shredUserKey: mockShred } = jest.requireMock<{ __shredUserKey: jest.Mock }>(
  '@renkei/delegate-client'
);

const ADA = 'ada@example.com';
const SESSION_ID = '00000000-0000-4000-8000-000000000801';
const EXPIRES = new Date('2030-01-01T00:00:00.000Z');

function signedIn(minutesAgo: number): void {
  mockContext.mockResolvedValue({
    ok: true,
    context: {
      session: {
        id: SESSION_ID,
        subject: ADA,
        roles: ['renkei-user'],
        expiresAt: EXPIRES,
        createdAt: new Date(Date.now() - minutesAgo * 60_000),
        actor: { subject: ADA, displayName: 'Ada', email: ADA, label: `Ada (${ADA})` },
      },
    },
  });
}

const lost = () => POST(new NextRequest('http://localhost/api/keys/lost', { method: 'POST' }));

describe('POST /api/keys/lost', () => {
  useTestDataStore();

  beforeEach(async () => {
    mockContext.mockReset();
    mockAudit.mockReset();
    mockShred.mockReset();
    await getDataStore().sessions.create({
      id: SESSION_ID,
      subject: ADA,
      roles: ['renkei-user'],
      expiresAt: EXPIRES,
    });
  });

  it('asks for a fresh sign-in when this one is older than fifteen minutes; nothing is removed', async () => {
    signedIn(20);
    const response = await lost();
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('reauthentication_required');
    expect(mockShred).not.toHaveBeenCalled();
    expect(await getDataStore().sessions.find(SESSION_ID)).not.toBeNull();
  });

  it('removes the caller’s own key on a recent sign-in, ends their sessions and records it', async () => {
    signedIn(2);
    mockShred.mockResolvedValue({ ok: true, val: true });
    const response = await lost();
    expect(response.status).toBe(200);
    expect(mockShred).toHaveBeenCalledWith(ADA);
    expect(await getDataStore().sessions.find(SESSION_ID)).toBeNull();
    expect(mockAudit).toHaveBeenCalledWith({
      actorSubject: ADA,
      action: 'encryption-key.lost',
    });
  });

  it('leaves the sessions standing when the key service cannot be reached', async () => {
    signedIn(2);
    mockShred.mockResolvedValue({ ok: false, err: { type: 'UNREACHABLE' } });
    const response = await lost();
    expect(response.status).toBe(503);
    expect(await getDataStore().sessions.find(SESSION_ID)).not.toBeNull();
    expect(mockAudit).not.toHaveBeenCalled();
  });
});
