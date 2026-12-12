/**
 * An authorization code is spent atomically: of two redemptions one is
 * issued tokens and the other refused, and the tokens the first was given
 * are revoked (RFC 6749 §4.1.2), whether the second arrives at the same
 * moment, after the first has finished, or while the first is still
 * writing its tokens.
 */

import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { registerDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { hashToken } from '@/lib/mcp-token';
import { resetInboundLimits } from '@/lib/inbound-rate-limit';
import { POST } from './route';

jest.mock('@renkei/settings', () => ({
  getOrgSettings: jest.fn().mockResolvedValue({
    ok: true,
    val: { accessTokenTtlMinutes: 60, refreshTokenTtlDays: 30 },
  }),
}));

const verifier = 'v'.repeat(64);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const redirectUri = 'http://127.0.0.1:3000/cb';

function tokenRequest(params: Record<string, string>): Promise<Response> {
  resetInboundLimits();
  return POST(
    new NextRequest('http://localhost/api/mcp/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: 'cli',
        client_secret: 'secret',
        ...params,
      }).toString(),
    })
  );
}

const db = useTestDataStore();

async function mintCode(): Promise<void> {
  const store = db.store;
  await store.oauthConsents.registerClient({
    clientId: 'cli',
    clientSecretHash: hashToken('secret'),
    clientName: 'Cli',
    redirectUris: [redirectUri],
    responseTypes: ['code'],
    grantTypes: ['authorization_code'],
  });
  await store.oauthConsents.insertAuthorizationCode({
    code: 'code-1',
    clientId: 'cli',
    subject: 'ann',
    scope: 'openid',
    redirectUri,
    codeChallenge: challenge,
    codeChallengeMethod: 'S256',
    roles: ['renkei-user'],
    expiresAt: new Date(Date.now() + 60_000),
  });
}

const redeem = () =>
  tokenRequest({
    grant_type: 'authorization_code',
    code: 'code-1',
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });

const refreshWith = (refreshToken: string) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });

it('leaves no working token after two concurrent redemptions', async () => {
  await mintCode();
  const answers = await Promise.all([redeem(), redeem()]);
  const bodies = await Promise.all(answers.map((answer) => answer.json()));
  // At most one is issued tokens; the other is refused as a replay. When
  // the replay lands while the winner is still writing, the winner is
  // refused too, having revoked what it wrote.
  const statuses = answers.map((answer) => answer.status);
  expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(1);
  expect(bodies).toContainEqual(
    expect.objectContaining({
      error: 'invalid_grant',
      error_description: 'Authorization code already used',
    })
  );
  // Whatever was given went with the replay.
  for (const [i, body] of bodies.entries()) {
    if (statuses[i] === 200) expect((await refreshWith(body.refresh_token)).status).toBe(400);
  }
});

it('revokes what the first redemption was given when the code comes back after it finished', async () => {
  await mintCode();
  const first = await redeem();
  expect(first.status).toBe(200);
  const issued = await first.json();
  expect((await refreshWith(issued.refresh_token)).status).toBe(200);

  const again = await redeem();
  expect(again.status).toBe(400);
  expect(await again.json()).toMatchObject({
    error: 'invalid_grant',
    error_description: 'Authorization code already used',
  });
  // The family the first refresh rotated into went with the replay too.
  const rotated = await (await refreshWith(issued.refresh_token)).json();
  expect(rotated).toMatchObject({ error: 'invalid_grant' });
});

it('refuses the winner when the replay lands while its tokens are still being written', async () => {
  await mintCode();
  const store = db.store;
  // The second redemption runs, start to finish, between the winner
  // spending the code and writing its refresh token: its revoke finds
  // nothing yet.
  let replay: Promise<Response> | null = null;
  registerDataStore({
    ...store,
    oauthTokens: {
      ...store.oauthTokens,
      insertRefreshToken: async (row) => {
        if (!replay) {
          replay = redeem();
          await replay;
        }
        return store.oauthTokens.insertRefreshToken(row);
      },
    },
  });

  const winner = await redeem();
  expect(replay).not.toBeNull();
  expect((await replay!).status).toBe(400);
  // The winner finds the mark once its tokens exist, revokes them and says so.
  expect(winner.status).toBe(400);
  expect(await winner.json()).toMatchObject({ error: 'invalid_grant' });
});
