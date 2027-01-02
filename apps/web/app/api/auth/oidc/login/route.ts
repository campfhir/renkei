import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { getDataStore } from '@renkei/db';
import { getTenantOidc } from '@/lib/tenant-operations';
import { getOrigin } from '@/lib/get-origin';
import { safeReturnPath } from '@/lib/return-path';
import { randomBytes, randomUUID } from 'crypto';
import { computeS256 } from '@/lib/oauth-pkce';
import { discoverOidc, entraEndpoints } from '@/lib/sign-in/discovery';
import { offeredSignInProviders, passwordSignInOffered } from '@/lib/sign-in/registrations';
import { leaveForProvider, ROUND_TRIP_MS } from '@/lib/sign-in/round-trip';
import { signInPageUrl } from '@/lib/sign-in-url';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';

/**
 * Every call writes a pending_oidc_signin row and fetches the IdP's
 * discovery document, with no session to gate on — it is the thing that
 * creates sessions. A person signs in a few times a day; a browser stuck
 * in a redirect loop is the legitimate worst case, and thirty a minute
 * leaves room for it while refusing a flood of row inserts.
 */
const LIMITS = {
  perClient: { limit: 30, windowMs: 60_000 },
  global: { limit: 600, windowMs: 60_000 },
};

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  // Empty means "no preference": the callback then lands on the home page
  // rather than this route hardcoding a landing. Only a
  // path on this origin is kept — anyone can author this query string, and
  // the callback would otherwise send a fresh session wherever it said.
  const redirect = safeReturnPath(searchParams.get('redirect')) ?? '';

  const verdict = checkInboundLimit('oidc/login', request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many sign-in attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } }
    );
  }

  try {
    // Get OIDC config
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
      // Nobody can sign in until the identity provider exists; the setup
      // page is where it is created. A browser arriving here from the
      // signed-out redirect would otherwise land on a JSON error.
      const originForSetup = await getOrigin(request);
      const base = originForSetup.ok ? originForSetup.val : request.nextUrl.origin;
      return NextResponse.redirect(new URL('/setup', base));
    }

    // With more than one way in (another provider, or a password), the person
    // picks on the sign-in page, whose
    // first button comes back here saying so. A list that cannot be read is
    // no choice: the organization's own sign-in goes ahead.
    if (searchParams.get('choice') !== 'organization') {
      const [offered, password] = await Promise.all([
        offeredSignInProviders(),
        passwordSignInOffered(),
      ]);
      if ((offered.ok && offered.val.length > 0) || password) {
        const originForPage = await getOrigin(request);
        const base = originForPage.ok ? originForPage.val : request.nextUrl.origin;
        const page = new URL(signInPageUrl(redirect || undefined), base);
        if (searchParams.get('fresh') === '1') page.searchParams.set('fresh', '1');
        return NextResponse.redirect(page);
      }
    }

    // Generate state (CSRF) and nonce (id_token replay). The nonce is sent to
    // the IdP and echoed back in the id_token, where the callback verifies it.
    // The PKCE verifier stays here; the callback presents it with the code.
    const state = randomUUID();
    const nonce = randomUUID();
    const codeVerifier = randomBytes(32).toString('base64url');

    // Store pending OIDC state
    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce,
      codeVerifier,
      expiresAt: new Date(Date.now() + ROUND_TRIP_MS),
    });

    // The authorization endpoint, from the IdP's discovery document.
    // SSRF-guarded: the issuer is operator-configured, but the fetch is still
    // constrained to a public https target so a stale or hostile issuer can't
    // drive a server-side request at an internal address.
    let authorizationEndpoint: string;
    try {
      const endpoints = (await discoverOidc(oidc.issuer)) ?? entraEndpoints(oidc.issuer);
      authorizationEndpoint = endpoints.authorizationEndpoint;
    } catch (error) {
      logger.warn(
        "a sign-in is starting, but the IdP's discovery document could not be fetched; falling back to the Azure AD v2.0 authorize endpoint: {error}",
        {
          component: 'auth/oidc',
          issuer: oidc.issuer,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      authorizationEndpoint = entraEndpoints(oidc.issuer).authorizationEndpoint;
    }

    // Build OIDC authorization URL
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
    authUrl.searchParams.set('code_challenge', computeS256(codeVerifier));
    authUrl.searchParams.set('code_challenge_method', 'S256');
    // A step that needs the person's credentials again ("I lost my key")
    // asks the provider not to answer from a sign-in it still remembers.
    if (searchParams.get('fresh') === '1') authUrl.searchParams.set('prompt', 'login');

    // The browser leaves with where to land and the state that binds the
    // answer to it; a stale session cookie is dropped (lib/sign-in/round-trip.ts).
    const response = NextResponse.redirect(authUrl);
    leaveForProvider(response, state, redirect);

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
