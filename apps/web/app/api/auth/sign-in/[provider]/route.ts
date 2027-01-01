/**
 * Start a sign-in through a provider the organization offers beside its
 * own (Microsoft, Google, GitHub): the browser is sent to the provider
 * with a single-use state, a nonce and a PKCE challenge, and comes back
 * to `./callback`.
 *
 * Started from Preferences to link an account (app/api/auth/link), the
 * round trip is filed under the person who is signed in, and the answer
 * becomes one more of their logins instead of a sign-in.
 */

import { randomBytes, randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { signedInRecently } from '@/lib/access';
import { logger } from '@/lib/logger';
import { getOrigin } from '@/lib/get-origin';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { computeS256 } from '@/lib/oauth-pkce';
import { safeReturnPath } from '@/lib/return-path';
import { discoverOidc } from '@/lib/sign-in/discovery';
import {
  callbackPath,
  GITHUB_OAUTH,
  isExternalProvider,
  OIDC_VENDORS,
  pendingProviderFor,
  PROVIDER_LABELS,
} from '@/lib/sign-in/providers';
import { getSignInRegistration } from '@/lib/sign-in/registrations';
import {
  clearLinkIntent,
  hasLinkIntent,
  LINK_RETURN_PATH,
  linkProviderFor,
} from '@/lib/sign-in/linking';
import { leaveForProvider, leaveToLink, ROUND_TRIP_MS } from '@/lib/sign-in/round-trip';
import { getSessionFromRequest } from '@/lib/session';

/** As the organization's own sign-in start: each call writes a row with no session to gate on. */
const LIMITS = {
  perClient: { limit: 30, windowMs: 60_000 },
  global: { limit: 600, windowMs: 60_000 },
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  const { provider } = await params;
  if (!isExternalProvider(provider)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const label = PROVIDER_LABELS[provider];

  const verdict = checkInboundLimit('sign-in/start', request, LIMITS);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many sign-in attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } }
    );
  }

  try {
    const registration = await getSignInRegistration(provider);
    if (!registration.ok) {
      logger.error(
        "a sign-in through {provider} could not start: the organization's registration with it could not be read, and the browser saw an error: {error}",
        { component: 'auth/sign-in', provider: label, error: registration.err.type }
      );
      return NextResponse.json({ error: 'Sign-in is not available' }, { status: 500 });
    }
    if (!registration.val?.enabled) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const origin = await getOrigin(request);
    if (!origin.ok) {
      logger.error(
        'a sign-in through {provider} could not start: the app origin could not be resolved, and the browser saw a config error',
        { component: 'auth/sign-in', provider: label }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }

    let authorizeUrl: string;
    let scope: string;
    if (provider === 'github') {
      authorizeUrl = GITHUB_OAUTH.authorizeUrl;
      scope = GITHUB_OAUTH.scope;
    } else {
      const vendor = OIDC_VENDORS[provider];
      const endpoints = await discoverOidc(vendor.discoveryIssuer);
      if (!endpoints) {
        logger.error(
          'a sign-in through {provider} could not start: its discovery document could not be read, and the browser saw an error',
          { component: 'auth/sign-in', provider: label }
        );
        return NextResponse.json({ error: 'Sign-in is not available' }, { status: 502 });
      }
      authorizeUrl = endpoints.authorizationEndpoint;
      scope = vendor.scope;
    }

    // Linking: the person pressed Link in Preferences a moment ago, and is still signed in.
    const linker = hasLinkIntent(request, provider) ? await getSessionFromRequest(request) : null;
    const linking = linker && signedInRecently(linker) ? linker.subject : null;

    const state = randomUUID();
    const nonce = randomUUID();
    const codeVerifier = randomBytes(32).toString('base64url');
    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce,
      provider: linking ? linkProviderFor(provider) : pendingProviderFor(provider),
      subject: linking,
      codeVerifier,
      expiresAt: new Date(Date.now() + ROUND_TRIP_MS),
    });

    const url = new URL(authorizeUrl);
    url.searchParams.set('client_id', registration.val.clientId);
    url.searchParams.set('redirect_uri', `${origin.val}${callbackPath(provider)}`);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', scope);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', computeS256(codeVerifier));
    url.searchParams.set('code_challenge_method', 'S256');
    if (provider !== 'github') {
      url.searchParams.set('nonce', nonce);
      // Which account, every time: a browser signed in to several would
      // otherwise be answered for whichever the provider thinks of first.
      url.searchParams.set('prompt', 'select_account');
    }

    const response = NextResponse.redirect(url);
    const redirect = safeReturnPath(new URL(request.url).searchParams.get('redirect')) ?? '';
    if (linking) leaveToLink(response, state, LINK_RETURN_PATH);
    else leaveForProvider(response, state, redirect);
    clearLinkIntent(response);
    return response;
  } catch (error) {
    logger.error(
      'a sign-in through {provider} could not start: an unexpected error, and the browser saw "Authentication setup failed": {error}',
      {
        component: 'auth/sign-in',
        provider: label,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Authentication setup failed' }, { status: 500 });
  }
}
