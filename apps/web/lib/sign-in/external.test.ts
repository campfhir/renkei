/**
 * @jest-environment node
 */
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { accountFromGithub, accountFromOidc, type ExternalDeps } from './external';
import { forgetSigningKeys } from './id-token';

const NOW = Date.UTC(2026, 0, 1);
const TENANT = '11111111-2222-4333-8444-555555555555';
const ENDPOINTS = {
  authorizationEndpoint: 'https://idp.example.test/authorize',
  tokenEndpoint: 'https://idp.example.test/token',
  jwksUri: 'https://idp.example.test/keys',
  discovered: true,
};
const exchange = {
  code: 'code-1',
  clientId: 'renkei-client',
  clientSecret: 'secret',
  redirectUri: 'https://renkei.example.test/api/auth/sign-in/google/callback',
  codeVerifier: 'v'.repeat(43),
  nonce: 'nonce-1',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function provider() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const sign = (claims: Record<string, unknown>) =>
    new SignJWT({ aud: 'renkei-client', nonce: 'nonce-1', ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setExpirationTime(NOW / 1000 + 600)
      .sign(privateKey);
  const deps = (idToken: string): ExternalDeps & { sent: URLSearchParams[] } => {
    const sent: URLSearchParams[] = [];
    return {
      sent,
      now: NOW,
      discover: async () => ENDPOINTS,
      fetchKeys: async () => ({ keys: [jwk] }),
      fetch: async (_url, init) => {
        sent.push(new URLSearchParams(String(init?.body)));
        return json({ id_token: idToken });
      },
    };
  };
  return { sign, deps };
}

describe('a Google or Microsoft account is what its signed id_token says', () => {
  beforeEach(() => forgetSigningKeys());

  it('names a Google account by Google and its sub, and sends the verifier with the code', async () => {
    const idp = await provider();
    const deps = idp.deps(
      await idp.sign({
        iss: 'https://accounts.google.com',
        sub: '1001',
        email: 'Ann@Gmail.test',
        name: 'Ann',
      })
    );
    expect(await accountFromOidc('google', exchange, deps)).toEqual({
      ok: true,
      found: {
        account: { provider: 'google', issuer: 'https://accounts.google.com', externalId: '1001' },
        email: 'ann@gmail.test',
        name: 'Ann',
      },
    });
    expect(deps.sent[0].get('code_verifier')).toBe(exchange.codeVerifier);
    expect(deps.sent[0].get('code')).toBe('code-1');
  });

  it("names a Microsoft account by its own tenant's issuer", async () => {
    const idp = await provider();
    const issuer = `https://login.microsoftonline.com/${TENANT}/v2.0`;
    const deps = idp.deps(await idp.sign({ iss: issuer, tid: TENANT, sub: 'ms-1' }));
    const result = await accountFromOidc('microsoft', exchange, deps);
    expect(result).toMatchObject({
      ok: true,
      found: { account: { provider: 'microsoft', issuer, externalId: 'ms-1' }, email: null },
    });
  });

  it('refuses a Microsoft token whose issuer is not the tenant it names', async () => {
    const idp = await provider();
    const deps = idp.deps(
      await idp.sign({
        iss: 'https://login.microsoftonline.com/99999999-2222-4333-8444-555555555555/v2.0',
        tid: TENANT,
        sub: 'ms-1',
      })
    );
    expect(await accountFromOidc('microsoft', exchange, deps)).toEqual({
      ok: false,
      reason: 'issuer mismatch',
    });
  });

  it('refuses a token written for another sign-in or another app', async () => {
    const idp = await provider();
    const google = { iss: 'https://accounts.google.com', sub: '1001' };
    expect(
      await accountFromOidc(
        'google',
        exchange,
        idp.deps(await idp.sign({ ...google, nonce: 'someone-elses' }))
      )
    ).toEqual({ ok: false, reason: 'nonce mismatch' });
    expect(
      await accountFromOidc(
        'google',
        exchange,
        idp.deps(await idp.sign({ ...google, aud: 'another-app' }))
      )
    ).toEqual({ ok: false, reason: 'audience does not include this client' });
  });

  it('refuses a token another issuer signed for Google', async () => {
    const idp = await provider();
    const deps = idp.deps(await idp.sign({ iss: 'https://evil.example.test', sub: '1001' }));
    expect(await accountFromOidc('google', exchange, deps)).toEqual({
      ok: false,
      reason: 'issuer mismatch',
    });
  });

  it('refuses when the provider will not exchange the code', async () => {
    const idp = await provider();
    const deps = { ...idp.deps(''), fetch: async () => json({ error: 'invalid_grant' }, 400) };
    expect(await accountFromOidc('google', exchange, deps)).toEqual({
      ok: false,
      reason: 'the code was not exchanged (400)',
    });
  });
});

describe('a GitHub account is its numeric id', () => {
  const github = (answers: Record<string, Response>): ExternalDeps & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      fetch: async (url) => {
        asked.push(url);
        return answers[url] ?? json({}, 404);
      },
    };
  };
  const TOKEN = 'https://github.com/login/oauth/access_token';

  it('reads the account and its verified first address', async () => {
    const deps = github({
      [TOKEN]: json({ access_token: 'gho_x' }),
      'https://api.github.com/user': json({ id: 583231, login: 'octocat', name: null }),
      'https://api.github.com/user/emails': json([
        { email: 'old@example.test', primary: false, verified: true },
        { email: 'Octo@Example.test', primary: true, verified: true },
      ]),
    });
    expect(await accountFromGithub(exchange, deps)).toEqual({
      ok: true,
      found: {
        account: { provider: 'github', issuer: 'https://github.com', externalId: '583231' },
        email: 'octo@example.test',
        name: 'octocat',
      },
    });
  });

  it('has no address when the first one is not verified', async () => {
    const deps = github({
      [TOKEN]: json({ access_token: 'gho_x' }),
      'https://api.github.com/user': json({ id: 7, login: 'seven' }),
      'https://api.github.com/user/emails': json([
        { email: 'seven@example.test', primary: true, verified: false },
      ]),
    });
    expect(await accountFromGithub(exchange, deps)).toMatchObject({
      ok: true,
      found: { email: null },
    });
  });

  it('refuses a code GitHub answers with an error', async () => {
    const deps = github({ [TOKEN]: json({ error: 'bad_verification_code' }) });
    expect(await accountFromGithub(exchange, deps)).toEqual({
      ok: false,
      reason: 'no access token came back',
    });
    expect(deps.asked).toEqual([TOKEN]);
  });
});
