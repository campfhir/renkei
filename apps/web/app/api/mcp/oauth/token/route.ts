import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { getOrgSettings, type OrgSettings } from '@renkei/settings';
import { getDataStore } from '@renkei/db';
import { randomUUID } from 'crypto';
import { storeAccessToken, generateSecret, hashToken, digestsMatch } from '@/lib/mcp-token';
import {
  readClientCredentials,
  verifyClientSecret,
  type ClientCredentials,
} from '@/lib/oauth-client-auth';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { isWellFormedVerifier, verifierMatchesChallenge } from '@/lib/oauth-pkce';

/**
 * security: unauthenticated until the client secret verifies, so throttled per
 * forwarded client address and per tenant before anything is read. A
 * well-behaved MCP client refreshes once an hour; sixty a minute from one
 * address is a loop or a guesser, and the per-tenant ceiling bounds what a
 * spoofed address can widen that to.
 */
const LIMITS = {
  perClient: { limit: 60, windowMs: 60_000 },
  global: { limit: 1_200, windowMs: 60_000 },
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const verdict = checkInboundLimit('oauth/token', request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'slow_down', error_description: 'Too many token requests' },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } }
    );
  }

  const settingsResult = await getOrgSettings();
  if (!settingsResult.ok) {
    logger.error(
      'a token request could not be served: the org settings could not be read; refused with server_error: {error}',
      {
        component: 'auth/oauth-token',
        error: settingsResult.err.message ?? settingsResult.err.type,
      }
    );
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
  const settings = settingsResult.val;

  try {
    const contentType = request.headers.get('content-type');
    let params: Record<string, string> = {};

    if (contentType?.includes('application/x-www-form-urlencoded')) {
      const text = await request.text();
      const searchParams = new URLSearchParams(text);
      for (const [key, value] of searchParams.entries()) {
        params[key] = value;
      }
    } else if (contentType?.includes('application/json')) {
      params = await request.json();
    } else {
      return NextResponse.json(
        {
          error: 'invalid_request',
          error_description:
            'Content-Type must be application/x-www-form-urlencoded or application/json',
        },
        { status: 400 }
      );
    }

    // why: accepted from the Authorization header as well as the body: the
    // registration response tells clients to use client_secret_basic.
    const credentials = readClientCredentials(request.headers.get('authorization'), params);

    // security: the client authenticates before the grant type is even looked
    // at. Nothing the request names decides whether it is checked.
    const authenticated = await authenticateClient(credentials);
    if (authenticated instanceof NextResponse) return authenticated;
    const clientId = authenticated.clientId;

    const grantType = params.grant_type;
    if (grantType === 'authorization_code') {
      return redeemCode(params, clientId, settings);
    } else if (grantType === 'refresh_token') {
      return exchangeRefreshToken(params, clientId, settings);
    } else {
      return NextResponse.json(
        {
          error: 'unsupported_grant_type',
          error_description: `Grant type '${grantType}' is not supported`,
        },
        { status: 400 }
      );
    }
  } catch (error) {
    logger.error(
      'a token request failed with an unexpected error; refused with server_error: {error}',
      {
        component: 'auth/oauth-token',
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
}

async function authenticateClient(
  credentials: ClientCredentials | null
): Promise<{ clientId: string } | NextResponse> {
  if (!credentials) {
    return NextResponse.json(
      {
        error: 'invalid_client',
        error_description:
          'Client authentication required: send an Authorization: Basic header, or client_id and client_secret in the body',
      },
      { status: 401 }
    );
  }
  const { clientId: client_id, clientSecret: client_secret } = credentials;

  const client = await getDataStore().oauthConsents.getClientCredentials(client_id);

  // security: digests are compared in constant time; the secret itself is not
  // stored.
  if (!client) {
    return NextResponse.json({ error: 'invalid_client' }, { status: 401 });
  }

  const secretCheck = verifyClientSecret(client.secretHash, client_secret, hashToken, digestsMatch);
  if (secretCheck !== 'ok') {
    if (secretCheck === 'unusable') {
      // why: not the client's fault, and not something it can act on. No digest
      // is stored for this row, so nothing it presents can ever match.
      logger.error(
        'OAuth client {client_id} has no secret digest on record, so no secret it presents can ever match; its token request was refused as invalid_client',
        {
          component: 'auth/oauth-token',
          client_id,
          hint: 'oauth_clients.client_secret_hash is NULL or absent — check migration 012 has run',
        }
      );
    }
    return NextResponse.json(
      {
        error: 'invalid_client',
        error_description:
          secretCheck === 'unusable'
            ? 'This client cannot be authenticated on this server. Register again.'
            : 'Client authentication failed',
      },
      { status: 401 }
    );
  }
  return { clientId: client_id };
}

async function redeemCode(
  params: Record<string, string>,
  client_id: string,
  settings: OrgSettings
): Promise<NextResponse> {
  const { code, redirect_uri, code_verifier } = params;

  if (!code || !redirect_uri) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        error_description: 'Missing required parameters: code, redirect_uri',
      },
      { status: 400 }
    );
  }

  try {
    const authCode = await getDataStore().oauthConsents.getAuthorizationCode(code);

    if (!authCode) {
      return NextResponse.json(
        { error: 'invalid_grant', error_description: 'Authorization code not found' },
        { status: 400 }
      );
    }

    if (authCode.clientId !== client_id) {
      return NextResponse.json(
        { error: 'invalid_grant', error_description: 'Client ID mismatch' },
        { status: 400 }
      );
    }

    // security: spent already, so whoever presents it now is the second party
    // to hold it.
    if (authCode.usedAt) return refuseReplay(code, client_id, authCode.subject);

    if (new Date() > authCode.expiresAt) {
      await getDataStore().oauthConsents.deleteAuthorizationCode(code);
      return NextResponse.json(
        { error: 'invalid_grant', error_description: 'Authorization code expired' },
        { status: 400 }
      );
    }

    if (authCode.redirectUri !== redirect_uri) {
      return NextResponse.json(
        { error: 'invalid_grant', error_description: 'Redirect URI mismatch' },
        { status: 400 }
      );
    }

    // security: PKCE is not optional. The authorize endpoint refuses a request
    // without an S256 challenge, so a code row without one was not minted by
    // this server's current flow and is not exchanged.
    if (authCode.codeChallengeMethod !== 'S256' || !authCode.codeChallenge) {
      await getDataStore().oauthConsents.deleteAuthorizationCode(code);
      return NextResponse.json(
        {
          error: 'invalid_grant',
          error_description: 'Authorization code was issued without PKCE; authorize again',
        },
        { status: 400 }
      );
    }
    if (!isWellFormedVerifier(code_verifier)) {
      return NextResponse.json(
        {
          error: 'invalid_request',
          error_description:
            'code_verifier is required: 43 to 128 unreserved characters (PKCE, RFC 7636)',
        },
        { status: 400 }
      );
    }
    if (!verifierMatchesChallenge(code_verifier, authCode.codeChallenge)) {
      // security: a wrong verifier burns the code: whoever holds it is
      // guessing.
      await getDataStore().oauthConsents.deleteAuthorizationCode(code);
      return NextResponse.json(
        { error: 'invalid_grant', error_description: 'PKCE verification failed' },
        { status: 400 }
      );
    }

    // invariant: the code is spent before anything is issued. Marking it used
    // is one statement, so of two concurrent redemptions only one gets the row
    // back. The loser is a replay (refuseReplay, below).
    const spent = await getDataStore().oauthConsents.takeAuthorizationCode(code, new Date());
    if (!spent) return refuseReplay(code, client_id, authCode.subject);

    const accessToken = generateSecret(32);
    const refreshToken = generateSecret(32);
    const tokenExpiresIn = settings.accessTokenTtlMinutes * 60;

    const refreshTokenId = randomUUID();
    const refreshTokenExpiresAt = new Date(
      Date.now() + settings.refreshTokenTtlDays * 24 * 60 * 60 * 1000
    );

    await getDataStore().oauthTokens.insertRefreshToken({
      tokenId: refreshTokenId,
      clientId: client_id,
      subject: authCode.subject,
      scope: authCode.scope,
      // why: carried forward so a later refresh (below) can reissue an access
      // token with the same roles, without re-touching the browser session.
      roles: authCode.roles,
      // security: only the digest is kept; the token itself exists solely in
      // the response below and in the client that receives it.
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshTokenExpiresAt,
    });

    // security: only the digest is stored, and this is the sole record binding
    // the token to a user. The MCP transport identifies its caller by it.
    await storeAccessToken({
      token: accessToken,
      clientId: client_id,
      subject: authCode.subject,
      scope: authCode.scope,
      roles: authCode.roles,
      ttlSeconds: tokenExpiresIn,
    });

    // why: a replay that marked the code while these tokens were being written
    // may have revoked before they existed. It marks before it revokes, so
    // looking now catches every order of the two.
    const after = await getDataStore().oauthConsents.getAuthorizationCode(code);
    if (after?.replayedAt) return refuseReplay(code, client_id, authCode.subject);

    return NextResponse.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: tokenExpiresIn,
      refresh_token: refreshToken,
      scope: authCode.scope || 'openid profile email',
    });
  } catch (error) {
    logger.error(
      'redeeming an authorization code for OAuth client {client_id} failed with an unexpected error; no token was issued: {error}',
      {
        component: 'auth/oauth-token',
        client_id,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
}

/**
 * security: a code presented after it was spent has more than one holder, so
 * every token the client holds for the person is revoked, those issued from
 * this code included (RFC 6749 §4.1.2).
 *
 * invariant: the replay mark comes first, so a redemption still writing its
 * tokens finds it once they exist and revokes them itself.
 */
async function refuseReplay(
  code: string,
  client_id: string,
  subject: string
): Promise<NextResponse> {
  await getDataStore().oauthConsents.markAuthorizationCodeReplayed(code, new Date());
  await getDataStore().oauthTokens.revokeClientTokens(client_id, subject);
  logger.warn(
    "an authorization code for OAuth client {client_id} was presented after it had been spent; {actor}'s tokens for that client were revoked and the request refused",
    {
      component: 'auth/oauth-token',
      ...(await whoIs(subject)),
      client_id,
    }
  );
  return NextResponse.json(
    { error: 'invalid_grant', error_description: 'Authorization code already used' },
    { status: 400 }
  );
}

async function exchangeRefreshToken(
  params: Record<string, string>,
  client_id: string,
  settings: OrgSettings
): Promise<NextResponse> {
  const { refresh_token } = params;

  if (!refresh_token) {
    return NextResponse.json(
      { error: 'invalid_request', error_description: 'Missing required parameter: refresh_token' },
      { status: 400 }
    );
  }

  try {
    // invariant: rotation with reuse detection (migration 147) is one
    // transaction, so the presented token is retired exactly when its successor
    // exists. The row is locked for the duration: two concurrent refreshes with
    // the same token must serialize, and the second must see the first's
    // rotation rather than both succeeding.
    const presentedHash = hashToken(refresh_token);
    const accessToken = generateSecret(32);
    const nextRefreshToken = generateSecret(32);
    const tokenExpiresIn = settings.accessTokenTtlMinutes * 60;

    // security: matched on the digest; the presented token is never compared
    // against anything stored in the clear. The store carries out the whole
    // exchange (oauthTokens.rotateRefreshToken). An expired token takes its
    // family with it, every rotated predecessor too.
    //
    // security: a token already rotated is reuse. It was already exchanged for
    // a successor, so two parties hold copies of the family's history: the
    // client (a retry that lost its response) or whoever lifted the token from
    // it. The server cannot tell which, so the whole family dies: every refresh
    // token descended from this authorization, and the subject's access tokens
    // for this client. A legitimate client re-authorizes through the browser; a
    // thief's copies stop working.
    //
    // invariant: otherwise the successor joins the family with the family's
    // absolute lifetime, fixed at the original authorization. Rotation never
    // extends it, so stale roles and a stolen copy alike can outlive sign-in by
    // at most refreshTokenTtlDays. The access token is stored for the original
    // grant's subject: the refreshed token acts as the same person, not as
    // whoever holds the refresh token. Its roles are re-derived from the
    // subject's current browser session when one is live, the freshest thing
    // the IdP has asserted about them, and otherwise the frozen roles stand.
    const outcome = await getDataStore().oauthTokens.rotateRefreshToken({
      presentedHash,
      clientId: client_id,
      now: new Date(),
      next: { tokenId: randomUUID(), tokenHash: hashToken(nextRefreshToken) },
      access: {
        tokenHash: hashToken(accessToken),
        expiresAt: new Date(Date.now() + tokenExpiresIn * 1000),
      },
    });

    if (outcome.outcome === 'reused') {
      logger.warn(
        "{actor}'s refresh token for OAuth client {client_id} was presented again after it had already been rotated; the whole token family was revoked and the request refused",
        {
          component: 'auth/oauth-token',
          ...(await whoIs(outcome.subject)),
          client_id,
          familyId: outcome.familyId,
        }
      );
    }
    if (outcome.outcome !== 'rotated') {
      const refusal = {
        not_found: 'Refresh token not found',
        client_mismatch: 'Client ID mismatch',
        expired: 'Refresh token expired',
        reused: 'Refresh token reuse detected; authorize again',
      }[outcome.outcome];
      return NextResponse.json(
        { error: 'invalid_grant', error_description: refusal },
        { status: 400 }
      );
    }

    return NextResponse.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: tokenExpiresIn,
      refresh_token: nextRefreshToken,
      scope: outcome.scope || 'openid profile email',
    });
  } catch (error) {
    logger.error(
      'rotating a refresh token for OAuth client {client_id} failed with an unexpected error; no token was issued: {error}',
      {
        component: 'auth/oauth-token',
        client_id,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'server_error' }, { status: 500 });
  }
}
