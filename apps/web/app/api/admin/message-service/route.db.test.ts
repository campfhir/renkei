/**
 * @jest-environment node
 *
 * The mail setup on a database of the test's own: what a save keeps, the
 * key the app makes for itself and publishes, that a service can check
 * the app's signature against the published key set, and who may do any
 * of it.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { createLocalJWKSet, jwtVerify } from 'jose';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { GET as keySet } from '@/app/api/auth/jwks/route';
import { messageService } from '@/lib/message-service/client';
import {
  currentSigner,
  listSigningKeys,
  publishedKeySet,
  rotateSigningKeys,
} from '@/lib/message-service/keys';
import { getMessageServiceSettings } from '@/lib/message-service/settings';
import { DELETE as removeKey, POST as newKey } from './keys/route';
import { GET, PUT } from './route';
import { POST as sendTest } from './test/route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const URL_ = 'http://test.local/api/admin/message-service';
const SERVICE = { url: 'https://mail.example.test', clientId: 'client_abc', from: '' };
const request = (path: string, method: string, body?: unknown) =>
  new NextRequest(`${URL_}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
const put = (body: unknown) => PUT(request('', 'PUT', body));
const setup = async () => (await GET(request('', 'GET'))).json();

useTestDataStore();

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  // Each test has a database of its own: nothing read from one is kept for the next.
  process.env.RENKEI_CONFIG_CACHE_TTL_MS = '0';
});

beforeEach(() => {
  mockCheckAccess.mockResolvedValue({
    subject: 'operator',
    roles: ['renkei-operator'],
    actor: { subject: 'operator', name: 'Ada Lovelace', email: 'ada@example.test' },
  });
});

describe('the mail setup', () => {
  it('starts with no service, no key, and the address the service will read keys from', async () => {
    expect(await setup()).toEqual({
      settings: { url: '', clientId: '', from: '' },
      keySetUrl: 'http://test.local/api/auth/jwks',
      keys: [],
    });
    expect(await (await keySet()).json()).toEqual({ keys: [] });
  });

  it('a first save keeps the settings and makes the app a key', async () => {
    const saved = await put({ ...SERVICE, url: 'https://mail.example.test/' });
    expect(saved.status).toBe(200);
    const body = await saved.json();
    expect(body.settings).toEqual(SERVICE);
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0].signs).toBe(true);
    expect(await getMessageServiceSettings({ fresh: true })).toEqual(SERVICE);

    await put({ ...SERVICE, from: 'Renkei <no-reply@example.test>' });
    expect((await setup()).keys).toHaveLength(1);
  });

  it('refuses half a setup and an address that is not one; nothing is saved', async () => {
    expect((await put({ url: 'https://mail.example.test', clientId: '' })).status).toBe(400);
    expect((await put({ url: 'mail', clientId: 'c' })).status).toBe(400);
    expect(await getMessageServiceSettings({ fresh: true })).toEqual({
      url: '',
      clientId: '',
      from: '',
    });
  });

  it('is an operator’s: anyone else is refused everywhere', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET(request('', 'GET'))).status).toBe(401);
    expect((await put(SERVICE)).status).toBe(401);
    expect((await newKey(request('/keys', 'POST'))).status).toBe(401);
    expect((await removeKey(request('/keys?kid=x', 'DELETE'))).status).toBe(401);
    expect((await sendTest(request('/test', 'POST', { to: 'a@b.test' }))).status).toBe(401);
  });
});

describe('the app’s keys', () => {
  it('the private half is kept sealed, and only the public half is published', async () => {
    await put(SERVICE);
    const [stored] = await getDataStore().messageSigningKeys.list();
    expect(stored.sealedPrivateKey).not.toContain('PRIVATE KEY');
    const { keys } = await (await keySet()).json();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: 'RSA', kid: stored.kid, alg: 'RS256', use: 'sig' });
    expect(Object.keys(keys[0]).sort()).toEqual(['alg', 'e', 'kid', 'kty', 'n', 'use']);
  });

  it('what the app signs checks out against the key set it publishes', async () => {
    await put(SERVICE);
    let assertion = '';
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/api/auth/token')) {
        assertion = JSON.parse(String(init?.body)).assertion;
        return Response.json({ access_token: 't', expires_in: 3600 });
      }
      return Response.json({ success: true, messageId: 'm1' }, { status: 202 });
    };
    const sent = await messageService(SERVICE, undefined, fetcher).sendEmail({
      to: 'ann@partner.test',
      subject: 's',
      template: 't',
      data: {},
    });
    expect(sent).toEqual({ ok: true, messageId: 'm1' });

    const published = createLocalJWKSet(await (await keySet()).json());
    const { payload } = await jwtVerify(assertion, published, {
      audience: 'https://mail.example.test/api/auth/token',
    });
    expect(payload).toMatchObject({ iss: 'client_abc', sub: 'client_abc' });
  });

  it('a key is good for ninety days, and the one to follow is made two weeks before it ends', async () => {
    const day = (n: number) => new Date(Date.UTC(2030, 0, 1 + n));
    await rotateSigningKeys(day(0));
    const [first] = await listSigningKeys(day(0));
    expect(first).toMatchObject({ signs: true, signsFrom: day(0), expiresAt: day(90) });

    await rotateSigningKeys(day(75));
    expect(await listSigningKeys(day(75))).toHaveLength(1);

    // Made and published, and not yet what signs.
    await rotateSigningKeys(day(76));
    await rotateSigningKeys(day(76));
    const both = await listSigningKeys(day(76));
    expect(both.map((key) => key.signs)).toEqual([false, true]);
    expect(both[0]).toMatchObject({ signsFrom: day(77), expiresAt: day(167) });
    expect((await publishedKeySet(day(76))).keys).toHaveLength(2);

    // A day on it signs; at ninety days the first is gone from the key set and the table.
    expect((await currentSigner(day(77)))?.kid).toBe(both[0].kid);
    expect((await publishedKeySet(day(90))).keys.map((key) => key.kid)).toEqual([both[0].kid]);
    await rotateSigningKeys(day(90));
    expect(await getDataStore().messageSigningKeys.list()).toHaveLength(1);
  });

  it('with every key expired, a new one is made and signs at once', async () => {
    const day = (n: number) => new Date(Date.UTC(2030, 0, 1 + n));
    await rotateSigningKeys(day(0));
    const [first] = await listSigningKeys(day(0));
    const later = await currentSigner(day(200));
    expect(later?.kid).not.toBe(first.kid);
    expect(await listSigningKeys(day(200))).toMatchObject([{ signs: true, signsFrom: day(200) }]);
  });

  it('a new key signs from then on, and the one before stays published until removed', async () => {
    await put(SERVICE);
    const [first] = (await setup()).keys;
    const made = await (await newKey(request('/keys', 'POST'))).json();
    expect(made.keys.map((key: { signs: boolean }) => key.signs)).toEqual([true, false]);
    expect(made.keys[1].kid).toBe(first.kid);
    expect((await (await keySet()).json()).keys).toHaveLength(2);

    const newest = made.keys[0].kid;
    const refused = await removeKey(request(`/keys?kid=${newest}`, 'DELETE'));
    expect(refused.status).toBe(409);

    const removed = await (await removeKey(request(`/keys?kid=${first.kid}`, 'DELETE'))).json();
    expect(removed.keys.map((key: { kid: string }) => key.kid)).toEqual([newest]);
    expect((await (await keySet()).json()).keys).toHaveLength(1);
  });
});

describe('a test message', () => {
  it('says so when no service is set up, and asks for an address', async () => {
    const none = await sendTest(request('/test', 'POST', { to: 'ada@example.test' }));
    expect(await none.json()).toEqual({ sent: false, reason: 'No message service is set up.' });
    expect((await sendTest(request('/test', 'POST', { to: 'ada' }))).status).toBe(400);
  });
});
