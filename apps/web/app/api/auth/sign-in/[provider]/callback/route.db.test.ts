/**
 * @jest-environment node
 *
 * A provider's answer to a sign-in, on a database of the test's own: who
 * is signed in, and everything that signs nobody in. What the provider
 * itself says (the code exchanged, the token's signature and claims) is
 * lib/sign-in/external.test.ts's; here it is answered outright.
 */

jest.mock('@/lib/sign-in/external', () => ({
  accountFromOidc: jest.fn(),
  accountFromGithub: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { saveSignInRegistration } from '@/lib/sign-in/registrations';
import { GET } from './route';

const external = jest.requireMock<{ accountFromOidc: jest.Mock; accountFromGithub: jest.Mock }>(
  '@/lib/sign-in/external'
);

const GOOGLE = { provider: 'google', issuer: 'https://accounts.google.com', externalId: '1001' };

useTestDataStore();

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  process.env.PUBLIC_BASE_URL = 'https://renkei.example.test';
});

async function pendingState(provider: string | null = 'sign-in:google', minutes = 10) {
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: 'nonce-1',
    provider,
    codeVerifier: 'v'.repeat(43),
    expiresAt: new Date(Date.now() + minutes * 60_000),
  });
  return state;
}

function answer(
  state: string,
  options: { provider?: string; cookie?: string | null; query?: string; returnTo?: string } = {}
) {
  const provider = options.provider ?? 'google';
  const cookie = options.cookie === undefined ? state : options.cookie;
  const cookies = [
    ...(cookie ? [`oidc_state=${cookie}`] : []),
    ...(options.returnTo ? [`oidc_redirect=${encodeURIComponent(options.returnTo)}`] : []),
  ];
  return GET(
    new NextRequest(
      `https://renkei.example.test/api/auth/sign-in/${provider}/callback?${options.query ?? `code=c-1&state=${state}`}`,
      { headers: cookies.length ? { cookie: cookies.join('; ') } : {} }
    ),
    { params: Promise.resolve({ provider }) }
  );
}

const sessionsOf = async (subject: string) =>
  (await getDataStore().sessions.latestRolesOf(subject)) !== null;
const landedOn = (response: Response) => {
  const url = new URL(response.headers.get('location') ?? 'https://none.test');
  return `${url.pathname}${url.search}`;
};

beforeEach(async () => {
  jest.clearAllMocks();
  await saveSignInRegistration(
    { provider: 'google', clientId: 'g-client', clientSecret: 'g-secret', enabled: true },
    new Date()
  );
  external.accountFromOidc.mockResolvedValue({
    ok: true,
    found: { account: GOOGLE, email: 'ann@gmail.test', name: 'Ann' },
  });
});

describe('a sign-in through Google, Microsoft or GitHub', () => {
  it('signs in the person who holds the account as a login, with no roles, where they were going', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'ann',
      ...GOOGLE,
      email: null,
    });
    const state = await pendingState();
    const response = await answer(state, { returnTo: '/projects' });

    expect(response.status).toBe(307);
    expect(landedOn(response)).toBe('/projects');
    expect(response.cookies.get('renkei_session')?.value).toBeTruthy();
    expect(await getDataStore().sessions.latestRolesOf('ann')).toEqual([]);
    const [login] = await getDataStore().logins.listForSubject('ann');
    expect(login.email).toBe('ann@gmail.test');
    expect(login.lastUsedAt).not.toBeNull();

    expect(external.accountFromOidc).toHaveBeenCalledWith(
      'google',
      expect.objectContaining({
        code: 'c-1',
        clientId: 'g-client',
        clientSecret: 'g-secret',
        nonce: 'nonce-1',
        codeVerifier: 'v'.repeat(43),
        redirectUri: 'https://renkei.example.test/api/auth/sign-in/google/callback',
      })
    );
  });

  it('an account nobody was given is nobody, though its address is a member’s', async () => {
    await getDataStore().identities.upsert({
      subject: 'ann',
      email: 'ann@gmail.test',
      displayName: 'Ann',
      idpGroups: [],
    });
    const state = await pendingState();
    const response = await answer(state);

    expect(landedOn(response)).toBe('/sign-in?problem=no-account');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(await sessionsOf('ann')).toBe(false);
  });

  it('a state is spent by its first answer', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'ann',
      ...GOOGLE,
      email: null,
    });
    const state = await pendingState();
    expect((await answer(state)).status).toBe(307);
    expect((await answer(state)).status).toBe(400);
  });

  it('refuses an answer in a browser that did not start the sign-in', async () => {
    const state = await pendingState();
    const response = await answer(state, { cookie: 'another-state' });
    expect(response.status).toBe(400);
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it("refuses a connector's round trip, the organization's, and another provider's", async () => {
    for (const provider of ['github', null, 'sign-in:github']) {
      const state = await pendingState(provider);
      expect((await answer(state)).status).toBe(400);
    }
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it('sends a person who took too long back to try again', async () => {
    const state = await pendingState('sign-in:google', -1);
    expect(landedOn(await answer(state))).toBe('/sign-in?problem=expired');
  });

  it('signs nobody in when the provider’s answer does not check out', async () => {
    external.accountFromOidc.mockResolvedValue({ ok: false, reason: 'nonce mismatch' });
    const state = await pendingState();
    const response = await answer(state);
    expect(landedOn(response)).toBe('/sign-in?problem=failed');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
  });

  it('signs nobody in through a provider that has been switched off', async () => {
    await saveSignInRegistration(
      { provider: 'google', clientId: 'g-client', enabled: false },
      new Date()
    );
    const state = await pendingState();
    expect(landedOn(await answer(state))).toBe('/sign-in?problem=unavailable');
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it('a person who says no at the provider is back at the sign-in page', async () => {
    const state = await pendingState();
    const response = await answer(state, { query: `error=access_denied&state=${state}` });
    expect(landedOn(response)).toBe('/sign-in?problem=cancelled');
    expect(await getDataStore().pendingSignins.findByState(state)).toBeNull();
  });

  it('is not there for a provider the app does not know', async () => {
    const state = await pendingState();
    expect((await answer(state, { provider: 'okta' })).status).toBe(404);
  });
});
