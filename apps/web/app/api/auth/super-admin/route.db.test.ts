/**
 * @jest-environment node
 *
 * The super admin's sign-in, on a database of the test's own: the secret
 * in the environment and nothing else gets a short session for the
 * Organization area.
 */

jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { POST } from './route';

const { recordAuditEvent } = jest.requireMock<{ recordAuditEvent: jest.Mock }>(
  '@/lib/audit-events'
);
const SECRET = 'a-secret-of-thirty-two-characters!!';

let caller = 0;
/** Each test posts from an address of its own, so one's tries are not counted against another. */
function post(secret: string, from = `10.1.0.${++caller}`) {
  const body = new URLSearchParams({ secret });
  return POST(
    new NextRequest('http://test.local/api/auth/super-admin', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-forwarded-for': from,
      },
    })
  );
}

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  process.env.SUPER_ADMIN_SECRET = SECRET;
});
afterAll(() => {
  delete process.env.SUPER_ADMIN_SECRET;
});

describe('POST /api/auth/super-admin', () => {
  it('signs in an administrator of the Organization area only, for an hour, and audits it', async () => {
    const before = Date.now();
    const response = await post(SECRET);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/admin/access');
    const id = response.cookies.get('renkei_session')?.value ?? '';
    const session = await getDataStore().sessions.find(id);
    expect(session).toMatchObject({
      subject: 'renkei:super-admin',
      roles: ['renkei-operator', 'renkei-user'],
      areas: ['admin'],
    });
    const lasts = (session?.expiresAt.getTime() ?? 0) - before;
    expect(lasts).toBeGreaterThan(59 * 60_000);
    expect(lasts).toBeLessThan(61 * 60_000);
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'super_admin.signed_in' })
    );
  });

  it('turns the wrong secret away with no session', async () => {
    const response = await post('not-the-secret-not-the-secret-no-no');
    expect(response.headers.get('location')).toBe('/sign-in/super-admin?problem=refused');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it('stops taking guesses from one address after a few, the right one included', async () => {
    const from = '10.9.9.9';
    for (let tries = 0; tries < 5; tries++) await post('wrong-wrong-wrong-wrong-wrong-wrong', from);
    const response = await post(SECRET, from);
    expect(response.headers.get('location')).toBe('/sign-in/super-admin?problem=wait');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
  });

  it('does not exist on a deployment that sets no secret, or one too short', async () => {
    delete process.env.SUPER_ADMIN_SECRET;
    expect((await post(SECRET)).status).toBe(404);
    process.env.SUPER_ADMIN_SECRET = 'short';
    expect((await post('short')).status).toBe(404);
  });
});
