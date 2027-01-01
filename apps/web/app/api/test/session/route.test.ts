/**
 * The browser suite's sign-in: a fresh identity and session, the cookie
 * set — on the suite's own database only, and a 404 for anything else.
 */

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { POST } from './route';

const TOKEN = 'route-test-seed-token';

function post(body: unknown, token = TOKEN): NextRequest {
  return new NextRequest('http://localhost/api/test/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-renkei-seed-token': token },
    body: JSON.stringify(body),
  });
}

async function signedIn(response: Response): Promise<{ subject: string; sessionId: string }> {
  const body: unknown = await response.json();
  const subject = typeof body === 'object' && body !== null ? Reflect.get(body, 'subject') : null;
  const sessionId =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'sessionId') : null;
  if (typeof subject !== 'string' || typeof sessionId !== 'string') throw new Error('no session');
  return { subject, sessionId };
}

useTestDataStore();

// The gate reads the flag and the database's name; the store itself is the
// test's own database, registered above.
const SUITE_DATABASE = 'postgres://renkei@127.0.0.1:54329/renkei_e2e_route_test';
const saved = { flag: process.env.RENKEI_E2E, url: process.env.DATABASE_URL };

beforeEach(() => {
  process.env.RENKEI_E2E_SEED_TOKEN = TOKEN;
  process.env.RENKEI_E2E = '1';
  process.env.DATABASE_URL = SUITE_DATABASE;
});

afterEach(() => {
  delete process.env.RENKEI_E2E_SEED_TOKEN;
  for (const [key, value] of [
    ['RENKEI_E2E', saved.flag],
    ['DATABASE_URL', saved.url],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('POST /api/test/session', () => {
  it('creates an identity and a session with the asked roles, and sets the cookie', async () => {
    const response = await POST(
      post({ roles: ['renkei-user', 'renkei-operator'], displayName: 'Ada Tester' })
    );
    expect(response.status).toBe(200);
    const { subject, sessionId } = await signedIn(response);
    expect(response.headers.get('set-cookie')).toContain(`renkei_session=${sessionId}`);

    const identity = await getDataStore().identities.get(subject);
    expect(identity).toMatchObject({ email: subject, displayName: 'Ada Tester' });
    const session = await getDataStore().sessions.find(sessionId);
    expect(session).toMatchObject({
      subject,
      roles: ['renkei-operator', 'renkei-user'],
      permissions: expect.arrayContaining(['*']),
    });
  });

  it('gives every call a subject of its own', async () => {
    const first = await signedIn(await POST(post({})));
    const second = await signedIn(await POST(post({})));
    expect(first.subject).not.toBe(second.subject);
  });

  it('is a 404 with the wrong token', async () => {
    expect((await POST(post({}, 'wrong-token'))).status).toBe(404);
  });

  it('is a 404 without a seed token configured', async () => {
    delete process.env.RENKEI_E2E_SEED_TOKEN;
    expect((await POST(post({}, ''))).status).toBe(404);
  });

  it("is a 404 on a database that is not the suite's, flag or not", async () => {
    process.env.DATABASE_URL = 'postgres://renkei@db:5432/renkei';
    expect((await POST(post({}))).status).toBe(404);
  });

  it('is a 404 without the flag, even on a suite-named database', async () => {
    delete process.env.RENKEI_E2E;
    expect((await POST(post({}))).status).toBe(404);
  });
});
