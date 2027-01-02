/**
 * @jest-environment node
 *
 * The organization's sign-in callback, on a database of the test's own
 * and against an identity provider that signs its tokens with a key of
 * the test's: who is signed in, as whom, and that a token the provider
 * did not sign signs nobody in.
 */

jest.mock('@/lib/tenant-operations', () => ({ getTenantOidc: jest.fn() }));
jest.mock('@/lib/safe-fetch', () => ({
  safeFetch: jest.fn(),
  assertPublicHttpsUrl: jest.fn(async (url: string) => new URL(url)),
  BlockedUrlError: class BlockedUrlError extends Error {},
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { randomUUID } from 'crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { forgetSigningKeys } from '@/lib/sign-in/id-token';
import { GET } from './route';

const { getTenantOidc } = jest.requireMock<{ getTenantOidc: jest.Mock }>('@/lib/tenant-operations');
const { safeFetch } = jest.requireMock<{ safeFetch: jest.Mock }>('@/lib/safe-fetch');

const ISSUER = 'https://idp.example.test';
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

useTestDataStore();

beforeAll(() => {
  process.env.PUBLIC_BASE_URL = 'https://renkei.example.test';
});

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let idpKey: Key;
let strangerKey: Key;
let tokenRequests: URLSearchParams[];
let idToken: string;

function sign(key: Key, claims: Record<string, unknown>) {
  return new SignJWT({ iss: ISSUER, aud: 'renkei', nonce: 'nonce-1', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 600)
    .sign(key);
}

beforeEach(async () => {
  jest.clearAllMocks();
  forgetSigningKeys();
  const idp = await generateKeyPair('RS256');
  idpKey = idp.privateKey;
  strangerKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(idp.publicKey)), kid: 'k1', alg: 'RS256' };
  tokenRequests = [];

  getTenantOidc.mockResolvedValue({
    ok: true,
    val: { issuer: ISSUER, clientId: 'renkei', clientSecret: 'secret' },
  });
  safeFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/.well-known/openid-configuration')) {
      return json({
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/keys`,
      });
    }
    if (url === `${ISSUER}/keys`) return json({ keys: [jwk] });
    if (url === `${ISSUER}/token`) {
      tokenRequests.push(new URLSearchParams(init?.body));
      return json({ access_token: 'a', token_type: 'Bearer', expires_in: 3600, id_token: idToken });
    }
    return new Response('not found', { status: 404 });
  });
});

/** Someone set the deployment up before these people arrived, and is its administrator. */
async function administratorThere() {
  const roles = getDataStore().roles;
  const administrator = (await roles.administrator())!;
  await roles.give({ subject: 'root', roleIds: [administrator.id], by: null, at: new Date() });
}

async function answer() {
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: 'nonce-1',
    codeVerifier: 'v'.repeat(43),
    expiresAt: new Date(Date.now() + 600_000),
  });
  return GET(
    new NextRequest(`https://renkei.example.test/api/auth/oidc/callback?code=c-1&state=${state}`, {
      headers: { cookie: `oidc_state=${state}` },
    })
  );
}

describe("the organization's sign-in callback", () => {
  it('makes the first person through it the administrator, while there is none', async () => {
    idToken = await sign(idpKey, { sub: 'first-sub', email: 'first@example.test', name: 'First' });
    expect((await answer()).status).toBe(307);
    expect(await getDataStore().roles.permissionsOf('first-sub')).toEqual(['*']);

    idToken = await sign(idpKey, { sub: 'next-sub', email: 'next@example.test', name: 'Next' });
    expect((await answer()).status).toBe(307);
    expect(await getDataStore().roles.permissionsOf('next-sub')).toEqual([]);
  });

  it('signs in a first-time person as the subject the IdP names, and keeps that as their login', async () => {
    await administratorThere();
    idToken = await sign(idpKey, { sub: 'ann-sub', email: 'Ann@Example.test', name: 'Ann' });
    const response = await answer();

    expect(response.status).toBe(307);
    expect(response.cookies.get('renkei_session')?.value).toBeTruthy();
    expect(await getDataStore().sessions.latestRolesOf('ann-sub')).toEqual([]);
    expect(await getDataStore().logins.listForSubject('ann-sub')).toEqual([
      expect.objectContaining({
        provider: 'organization',
        issuer: ISSUER,
        externalId: 'ann-sub',
        email: 'ann@example.test',
      }),
    ]);
    expect((await getDataStore().identities.get('ann-sub'))?.email).toBe('ann@example.test');
    expect(tokenRequests[0].get('code_verifier')).toBe('v'.repeat(43));
  });

  it('signs in whoever holds the login, when it has been given to another person', async () => {
    await administratorThere();
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'person-1',
      provider: 'organization',
      issuer: ISSUER,
      externalId: 'ann-sub',
      email: null,
    });
    idToken = await sign(idpKey, { sub: 'ann-sub', email: 'ann@example.test' });
    const response = await answer();

    expect(response.status).toBe(307);
    expect(await getDataStore().sessions.latestRolesOf('person-1')).toEqual([]);
    expect(await getDataStore().sessions.latestRolesOf('ann-sub')).toBeNull();
    expect(await getDataStore().identities.get('ann-sub')).toBeNull();
  });

  it('signs nobody in on a token the IdP did not sign, whatever it claims', async () => {
    idToken = await sign(strangerKey, { sub: 'ann-sub', email: 'ann@example.test' });
    const response = await answer();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid id_token' });
    expect(response.cookies.get('renkei_session')?.value).toBeFalsy();
    expect(await getDataStore().sessions.latestRolesOf('ann-sub')).toBeNull();
    expect(await getDataStore().logins.listForSubject('ann-sub')).toEqual([]);
  });

  it('signs nobody in on a signed token written for another app', async () => {
    idToken = await sign(idpKey, { sub: 'ann-sub', aud: 'another-app' });
    const response = await answer();
    expect(response.status).toBe(400);
    expect(await getDataStore().logins.listForSubject('ann-sub')).toEqual([]);
  });
});
