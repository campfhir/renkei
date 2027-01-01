/**
 * @jest-environment node
 *
 * The organization's registrations with Microsoft, Google and GitHub, on a
 * database of the test's own: what is listed, what a save needs, that a
 * secret is sealed and kept, and who may do any of it.
 */

jest.mock('@/lib/access', () => ({
  checkAccess: jest.fn(),
  ROLE_OPERATOR: 'renkei-operator',
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  getSignInRegistration,
  offeredSignInProviders,
  passwordSignInOffered,
} from '@/lib/sign-in/registrations';
import { DELETE, GET, PUT } from './route';

const { checkAccess: mockCheckAccess } = jest.requireMock<{ checkAccess: jest.Mock }>(
  '@/lib/access'
);

const URL_ = 'http://test.local/api/admin/sign-in-providers';
const put = (body: unknown) =>
  PUT(new NextRequest(URL_, { method: 'PUT', body: JSON.stringify(body) }));
const operator = (signedInMinutesAgo = 1) => ({
  subject: 'operator',
  roles: ['renkei-operator'],
  createdAt: new Date(Date.now() - signedInMinutesAgo * 60_000),
  actor: { subject: 'operator', name: null, email: null },
});

useTestDataStore();

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
});

beforeEach(() => {
  jest.clearAllMocks();
  mockCheckAccess.mockResolvedValue(operator());
});

describe('/api/admin/sign-in-providers', () => {
  it('lists the three providers, none registered, each with the address to register', async () => {
    const body = await (await GET(new NextRequest(URL_))).json();
    expect(body.providers.map((row: { provider: string }) => row.provider)).toEqual([
      'microsoft',
      'google',
      'github',
    ]);
    expect(body.providers[1]).toMatchObject({
      label: 'Google',
      registered: false,
      enabled: false,
      clientId: '',
    });
    expect(body.providers[1].callbackUrl).toMatch(/\/api\/auth\/sign-in\/google\/callback$/);
  });

  it('switches password sign-in, which has nothing to register, on and off', async () => {
    expect((await (await GET(new NextRequest(URL_))).json()).password).toBe(false);
    expect(await passwordSignInOffered()).toBe(false);

    const on = await put({ provider: 'password', enabled: true });
    expect(await on.json()).toEqual({ provider: 'password', enabled: true });
    expect(await passwordSignInOffered()).toBe(true);
    const listed = await (await GET(new NextRequest(URL_))).json();
    expect(listed.password).toBe(true);
    // It is not one of the providers with a registration.
    expect(listed.providers).toHaveLength(3);
    expect((await offeredSignInProviders()).val).toEqual([]);

    await put({ provider: 'password', enabled: false });
    expect(await passwordSignInOffered()).toBe(false);
    expect((await put({ provider: 'password', enabled: 'yes' })).status).toBe(400);
  });

  it('switches password sign-in only on a recent sign-in', async () => {
    mockCheckAccess.mockResolvedValue(operator(20));
    expect((await put({ provider: 'password', enabled: true })).status).toBe(403);
    expect(await passwordSignInOffered()).toBe(false);
  });

  it('a first save needs a secret', async () => {
    const response = await put({ provider: 'google', clientId: 'g-client', enabled: true });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'A client secret is required' });
    expect(await getDataStore().signInProviders.get('google')).toBeNull();
  });

  it('seals the secret, offers the provider, and never lists the secret', async () => {
    const saved = await put({
      provider: 'google',
      clientId: ' g-client ',
      clientSecret: 'g-secret',
      enabled: true,
    });
    expect(saved.status).toBe(200);

    const stored = await getDataStore().signInProviders.get('google');
    expect(stored?.clientId).toBe('g-client');
    expect(stored?.clientSecret).not.toContain('g-secret');
    expect(await getSignInRegistration('google')).toMatchObject({
      ok: true,
      val: { clientSecret: 'g-secret', enabled: true },
    });
    expect(await offeredSignInProviders()).toEqual({ ok: true, val: ['google'] });

    const listed = JSON.stringify(await (await GET(new NextRequest(URL_))).json());
    expect(listed).not.toContain('g-secret');
    expect(listed).not.toContain(stored?.clientSecret);
  });

  it('a later save without a secret keeps the one stored; switched off, it is not offered', async () => {
    await put({ provider: 'github', clientId: 'gh', clientSecret: 'gh-secret', enabled: true });
    const response = await put({ provider: 'github', clientId: 'gh-2', enabled: false });
    expect(response.status).toBe(200);
    expect(await getSignInRegistration('github')).toMatchObject({
      ok: true,
      val: { clientId: 'gh-2', clientSecret: 'gh-secret', enabled: false },
    });
    expect(await offeredSignInProviders()).toEqual({ ok: true, val: [] });
  });

  it("one provider's sealed secret does not open as another's", async () => {
    await put({ provider: 'google', clientId: 'g', clientSecret: 'g-secret', enabled: true });
    const google = await getDataStore().signInProviders.get('google');
    await getDataStore().signInProviders.save({
      provider: 'github',
      clientId: 'gh',
      clientSecret: google?.clientSecret,
      enabled: true,
      at: new Date(),
    });
    expect(await getSignInRegistration('github')).toEqual({
      ok: false,
      err: expect.objectContaining({ type: 'DECRYPTION_ERROR' }),
    });
  });

  it('forgets a registration', async () => {
    await put({ provider: 'google', clientId: 'g', clientSecret: 's', enabled: true });
    const response = await DELETE(new NextRequest(`${URL_}?provider=google`, { method: 'DELETE' }));
    expect(response.status).toBe(200);
    expect(await getDataStore().signInProviders.get('google')).toBeNull();
  });

  it('refuses a provider it does not know', async () => {
    expect(
      (await put({ provider: 'okta', clientId: 'x', clientSecret: 's', enabled: true })).status
    ).toBe(400);
  });

  it('needs a recent sign-in to change anything, though not to look', async () => {
    mockCheckAccess.mockResolvedValue(operator(20));
    const response = await put({
      provider: 'google',
      clientId: 'g',
      clientSecret: 's',
      enabled: true,
    });
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('reauthentication_required');
    expect(await getDataStore().signInProviders.get('google')).toBeNull();
    expect((await GET(new NextRequest(URL_))).status).toBe(200);
  });

  it('is an operator’s', async () => {
    mockCheckAccess.mockResolvedValue(null);
    expect((await GET(new NextRequest(URL_))).status).toBe(401);
    expect(
      (await put({ provider: 'google', clientId: 'g', clientSecret: 's', enabled: true })).status
    ).toBe(401);
  });
});
