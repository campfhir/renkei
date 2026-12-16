import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { getDataStore } from '@renkei/db';
import { getTenantOidc } from '@/lib/tenant-operations';
import { getOrigin } from '@/lib/get-origin';
import { sessionCookieName } from '@/lib/session';
import { safeReturnPath } from '@/lib/return-path';
import { oidcDiscoveryUrl } from '@/lib/oidc-discovery';
import { safeFetch } from '@/lib/safe-fetch';
import { randomUUID } from 'crypto';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';

/**
 * why: every call writes a pending_oidc_signin row and fetches the IdP's
 * discovery document, with no session to gate on, since this is what creates
 * sessions. A person signs in a few times a day; a browser stuck in a
 * redirect loop is the legitimate worst case, and thirty a minute leaves
 * room for it while refusing a flood of row inserts.
 */
const LIMITS = {
  perClient: { limit: 30, windowMs: 60_000 },
  global: { limit: 600, windowMs: 60_000 },
};

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  // why: empty means "no preference". The callback then lands on the home
  // page rather than this route hardcoding a landing.
  //
  // security: only a path on this origin is kept. Anyone can author this query
  // string, and the callback would otherwise send a fresh session wherever it
  // said.
  const redirect = safeReturnPath(searchParams.get('redirect')) ?? '';

  const verdict = checkInboundLimit('oidc/login', request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many sign-in attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } }
    );
  }

  try {
    const oidcResult = await getTenantOidc();
    if (!oidcResult.ok) {
      logger.error(
        'a sign-in could not start: the OIDC configuration could not be read, and the browser saw an error: {error}',
        {
          component: 'auth/oidc',
          error: oidcResult.err.message ?? oidcResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Failed to retrieve OIDC configuration' }, { status: 500 });
    }
    const oidc = oidcResult.val;
    if (!oidc) {
      // why: nobody can sign in until the identity provider exists, and the setup
      // page is where it is created. A browser arriving here from the signed-out
      // redirect would otherwise land on a JSON error.
      const originForSetup = await getOrigin(request);
      const base = originForSetup.ok ? originForSetup.val : request.nextUrl.origin;
      return NextResponse.redirect(new URL('/setup', base));
    }

    // security: state guards against CSRF, the nonce against id_token replay.
    // The nonce is sent to the IdP and echoed back in the id_token, where the
    // callback verifies it.
    const state = randomUUID();
    const nonce = randomUUID();
    const stateExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce,
      expiresAt: stateExpiresAt,
    });

    const discoveryUrl = oidcDiscoveryUrl(oidc.issuer);
    let authorizationEndpoint: string;

    console.log(`[OIDC] Fetching discovery from: ${discoveryUrl}`);

    try {
      // security: the issuer is operator-configured, but the fetch is still held
      // to a public https target so a stale or hostile issuer cannot drive a
      // server-side request at an internal address.
      const discoveryResponse = await safeFetch(discoveryUrl);
      if (discoveryResponse.ok) {
        const discovery = await discoveryResponse.json();
        authorizationEndpoint = discovery.authorization_endpoint;
        console.log(`[OIDC] Discovery successful, using endpoint: ${authorizationEndpoint}`);
      } else {
        console.log(
          `[OIDC] Discovery failed with status ${discoveryResponse.status}, using Azure AD fallback`
        );
        // vendor: Azure AD's v2.0 authorize endpoint. An issuer that already ends
        // in /v2.0 would otherwise repeat the segment.
        const baseIssuer = oidc.issuer.endsWith('/v2.0') ? oidc.issuer.slice(0, -5) : oidc.issuer;
        authorizationEndpoint = `${baseIssuer}/oauth2/v2.0/authorize`;
      }
    } catch (error) {
      logger.warn(
        "a sign-in is starting, but the IdP's discovery document could not be fetched; falling back to the Azure AD v2.0 authorize endpoint: {error}",
        {
          component: 'auth/oidc',
          issuer: oidc.issuer,
          discoveryUrl,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      // vendor: Azure AD's v2.0 authorize endpoint. An issuer that already ends
      // in /v2.0 would otherwise repeat the segment.
      const baseIssuer = oidc.issuer.endsWith('/v2.0') ? oidc.issuer.slice(0, -5) : oidc.issuer;
      authorizationEndpoint = `${baseIssuer}/oauth2/v2.0/authorize`;
    }

    const originResult = await getOrigin(request);
    if (!originResult.ok) {
      logger.error(
        'a sign-in could not start: the app origin could not be resolved, and the browser saw a config error: {error}',
        {
          component: 'auth/oidc',
          error: originResult.err.message ?? originResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }
    const origin = originResult.val;
    const authUrl = new URL(authorizationEndpoint);
    authUrl.searchParams.set('client_id', oidc.clientId);
    authUrl.searchParams.set('redirect_uri', `${origin}/api/auth/oidc/callback`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid profile email');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);

    const response = NextResponse.redirect(authUrl);

    // why: the proxy can only check that a session cookie is present, since it
    // runs before the database is reachable. A cookie whose session has expired
    // or been revoked leaves every protected route allowed but unauthenticated,
    // with no path back here. Dropping it now means abandoning the flow leaves
    // the browser plainly signed out instead of stuck; the callback issues a
    // fresh cookie.
    response.cookies.delete(sessionCookieName());

    response.cookies.set('oidc_redirect', redirect, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 10 * 60,
    });

    // security: binds the flow to this browser. The callback requires this
    // cookie to match the state it receives, so a state+code pair captured by an
    // attacker and replayed into a victim's browser (login CSRF / session
    // fixation) fails: the victim's browser never carries the attacker's state
    // cookie.
    //
    // vendor: sameSite 'lax' still sends it on the top-level redirect back from
    // the IdP.
    response.cookies.set('oidc_state', state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 10 * 60,
    });

    return response;
  } catch (error) {
    logger.error(
      'a sign-in could not start: an unexpected error, and the browser saw "Authentication setup failed": {error}',
      {
        component: 'auth/oidc',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Authentication setup failed' }, { status: 500 });
  }
}
