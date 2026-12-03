/**
 * The organization's credential on a remote MCP server, on the in-memory
 * store: what a request carries for each kind, when an OAuth sign-in is
 * refreshed, and what a withdrawn sign-in leaves behind.
 */

import { randomBytes } from 'node:crypto';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { decrypt, encrypt } from '@renkei/crypto';
import { ok, err } from '@campfhir/safe-functions/helpers';
import {
  createServer,
  getSealedOrgCredential,
  getServer,
  parseOrgTokens,
  serializeOrgTokens,
  type McpOrgAuthKind,
} from '@renkei/connector-mcp';
import type { ProviderAdapter } from '@renkei/provider-grants';
import { silentDelegateLogger } from './grants';
import { OrgCredentials } from './mcp-org';

const key = randomBytes(32);
const HOUR = 3_600_000;

async function server(kind: McpOrgAuthKind, secret: string | null, header: string | null = null) {
  const created = await createServer({
    slug: `s${randomBytes(4).toString('hex')}`,
    name: 'Keeper Docs',
    url: 'https://keeper.example.test/mcp',
    transport: 'streamable_http',
    authMode: 'org',
    context: '',
    scopes: null,
    clientId: 'client',
    encryptedClientSecret: null,
    enabled: true,
    orgAuthKind: kind,
    orgAuthHeader: header,
    encryptedOrgCredential: secret === null ? null : encrypt(secret, key),
  });
  if (!created.ok) throw new Error('could not create the server');
  return created.val;
}

/** An adapter that answers each refresh from a script and remembers what it was asked. */
function adapter(
  answers: Array<'revoked' | 'failed' | { accessToken: string; refreshToken: string }>
): ProviderAdapter & { asked: string[] } {
  const asked: string[] = [];
  return {
    provider: 'mcp:test',
    asked,
    async refreshTokens(_clientId, refreshToken) {
      asked.push(refreshToken);
      const answer = answers.shift() ?? 'failed';
      if (answer === 'revoked') return err('GRANT_REVOKED' as const);
      if (answer === 'failed') return err('REFRESH_FAILED' as const);
      return ok({ ...answer, expiresAt: new Date(Date.now() + HOUR) });
    },
  };
}

async function storedTokens(serverId: string) {
  const stored = await getSealedOrgCredential(serverId);
  if (!stored.ok || !stored.val) return null;
  const opened = decrypt(stored.val.sealed, key);
  return opened.ok ? parseOrgTokens(opened.val) : null;
}

describe("the organization's credential on an MCP server", () => {
  const credentials = new OrgCredentials(key, silentDelegateLogger);
  const noRefresh = { clientId: 'client', adapter: null };

  beforeEach(() => registerDataStore(createMemoryDataStore()));
  afterEach(() => resetDataStore());

  it('sends a token as a bearer', async () => {
    const keeper = await server('bearer', 'tok_123');
    expect(await credentials.open(keeper, noRefresh)).toEqual({
      ok: true,
      credential: { header: 'authorization', value: 'Bearer tok_123', refreshable: false },
    });
  });

  it('sends an API key in the header the admin named, as typed', async () => {
    const keeper = await server('header', 'key_abc', 'X-API-Key');
    expect(await credentials.open(keeper, noRefresh)).toEqual({
      ok: true,
      credential: { header: 'X-API-Key', value: 'key_abc', refreshable: false },
    });
  });

  it('says nothing is configured before a key is typed in or a sign-in completed', async () => {
    const keeper = await server('bearer', null);
    expect(await credentials.open(keeper, noRefresh)).toEqual({
      ok: false,
      error: 'NOT_CONFIGURED',
    });
    // A key left from before the server was switched to a sign-in is not a sign-in.
    const switched = await server('oauth', 'an old key');
    expect(await credentials.open(switched, noRefresh)).toEqual({
      ok: false,
      error: 'NOT_CONFIGURED',
    });
  });

  it('refuses a credential another key sealed', async () => {
    const keeper = await server('bearer', 'tok_123');
    const stranger = new OrgCredentials(randomBytes(32), silentDelegateLogger);
    expect(await stranger.open(keeper, noRefresh)).toEqual({
      ok: false,
      error: 'GRANT_UNREADABLE',
    });
  });

  it('uses a sign-in that is not about to expire as it is', async () => {
    const tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + HOUR };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    const refresh = adapter([]);
    expect(await credentials.open(keeper, { clientId: 'client', adapter: refresh })).toEqual({
      ok: true,
      credential: { header: 'authorization', value: 'Bearer a1', refreshable: true },
    });
    expect(refresh.asked).toEqual([]);
  });

  it('refreshes a sign-in about to expire, and seals the new tokens for everybody', async () => {
    const tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + 30_000 };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    const refresh = adapter([{ accessToken: 'a2', refreshToken: 'r2' }]);
    const opened = await credentials.open(keeper, { clientId: 'client', adapter: refresh });
    expect(opened).toEqual({
      ok: true,
      credential: { header: 'authorization', value: 'Bearer a2', refreshable: true },
    });
    expect(refresh.asked).toEqual(['r1']);
    expect(await storedTokens(keeper.id)).toMatchObject({ accessToken: 'a2', refreshToken: 'r2' });
  });

  it('refreshes once more when the server just refused the token', async () => {
    const tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + HOUR };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    const refresh = adapter([{ accessToken: 'a2', refreshToken: 'r1' }]);
    const opened = await credentials.open(keeper, { clientId: 'client', adapter: refresh }, true);
    expect(opened.ok && opened.credential.value).toBe('Bearer a2');
  });

  it('keeps the sign-in when a refresh fails for a reason that may pass', async () => {
    const tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + 30_000 };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    const opened = await credentials.open(keeper, {
      clientId: 'client',
      adapter: adapter(['failed']),
    });
    expect(opened).toEqual({ ok: false, error: 'REFRESH_FAILED' });
    expect(await storedTokens(keeper.id)).toMatchObject({ accessToken: 'a1' });
  });

  it('removes a sign-in its authorization server withdrew, so the admin page says to sign in again', async () => {
    const tokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: Date.now() + 30_000 };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    const opened = await credentials.open(keeper, {
      clientId: 'client',
      adapter: adapter(['revoked']),
    });
    expect(opened).toEqual({ ok: false, error: 'GRANT_REVOKED' });
    const after = await getServer(keeper.id);
    expect(after.ok && after.val?.hasOrgCredential).toBe(false);
  });

  it('uses an access token with no refresh token until the server refuses it', async () => {
    const tokens = { accessToken: 'a1', refreshToken: '', expiresAt: Date.now() - HOUR };
    const keeper = await server('oauth', serializeOrgTokens(tokens));
    expect(await credentials.open(keeper, noRefresh, true)).toEqual({
      ok: true,
      credential: { header: 'authorization', value: 'Bearer a1', refreshable: false },
    });
  });
});
