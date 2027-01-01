/**
 * A provider's answer to a sign-in started at `../route.ts`. The account
 * it names is signed in only when a login row says whose it is: an
 * account nobody was given goes back to the sign-in page, told so.
 *
 * A sign-in here carries no roles. Roles are what the organization's own
 * provider says of its members, and no other provider speaks for it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs, getDataStore } from '@renkei/db';
import { accessAtSignIn } from '@/lib/person-access';
import { logger } from '@/lib/logger';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { safeReturnPath } from '@/lib/return-path';
import {
  createSession,
  sessionCookieName,
  sessionCookieOptions,
  SESSION_TTL_SECONDS,
} from '@/lib/session';
import { accountFromGithub, accountFromOidc } from '@/lib/sign-in/external';
import { personForExternalLogin } from '@/lib/sign-in/logins';
import {
  callbackPath,
  isExternalProvider,
  pendingProviderFor,
  PROVIDER_LABELS,
} from '@/lib/sign-in/providers';
import { getSignInRegistration } from '@/lib/sign-in/registrations';
import { backFromProvider, returnPathOf, stateIsThisBrowsers } from '@/lib/sign-in/round-trip';
import { signInPageUrl } from '@/lib/sign-in-url';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
): Promise<NextResponse> {
  const { provider } = await params;
  if (!isExternalProvider(provider)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const label = PROVIDER_LABELS[provider];
  const pendingSignins = getDataStore().pendingSignins;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');

  const origin = await getOrigin(request);
  if (!origin.ok) return NextResponse.json({ error: 'Config error' }, { status: 500 });
  const redirect = safeReturnPath(returnPathOf(request)) ?? '/';

  /** Back to the sign-in page with what went wrong, the round trip's cookies cleared. */
  const backToSignIn = (problem: string) => {
    const response = NextResponse.redirect(
      new URL(signInPageUrl(redirect === '/' ? undefined : redirect, problem), origin.val)
    );
    backFromProvider(response);
    return response;
  };

  // The person said no at the provider, or closed its page.
  if (searchParams.get('error')) {
    if (state && stateIsThisBrowsers(request, state)) await pendingSignins.deleteByState(state);
    return backToSignIn('cancelled');
  }
  if (!code || !state) {
    return NextResponse.json({ error: 'Missing code or state' }, { status: 400 });
  }

  try {
    const pending = await pendingSignins.findByState(state);
    // A connector's round trip, or another provider's, is not this sign-in's.
    if (!pending || pending.provider !== pendingProviderFor(provider) || pending.subject) {
      return NextResponse.json({ error: 'Invalid or expired state' }, { status: 400 });
    }
    // Single use, whatever happens next.
    await pendingSignins.deleteByState(state);
    if (pending.expiresAt < new Date()) return backToSignIn('expired');
    if (!stateIsThisBrowsers(request, state)) {
      logger.warn(
        'a sign-in answer from {provider} arrived without the state cookie its start set in the browser; rejected and the state consumed, so nobody was signed in',
        { component: 'auth/sign-in', provider: label }
      );
      const response = NextResponse.json({ error: 'Invalid state' }, { status: 400 });
      backFromProvider(response);
      return response;
    }

    const registration = await getSignInRegistration(provider);
    if (!registration.ok || !registration.val?.enabled) {
      logger.error(
        "a sign-in answer from {provider} could not be served: the organization's registration with it is off or could not be read; nobody was signed in",
        { component: 'auth/sign-in', provider: label }
      );
      return backToSignIn('unavailable');
    }

    const exchange = {
      code,
      clientId: registration.val.clientId,
      clientSecret: registration.val.clientSecret,
      redirectUri: `${origin.val}${callbackPath(provider)}`,
      codeVerifier: pending.codeVerifier,
    };
    const result =
      provider === 'github'
        ? await accountFromGithub(exchange)
        : await accountFromOidc(provider, { ...exchange, nonce: pending.nonce });
    if (!result.ok) {
      logger.warn('a sign-in through {provider} was refused ({reason}); nobody was signed in', {
        component: 'auth/sign-in',
        provider: label,
        reason: result.reason,
      });
      return backToSignIn('failed');
    }
    const { account, email } = result.found;

    const subject = await personForExternalLogin(account, email, new Date());
    if (!subject) {
      logger.warn(
        'the {provider} account {account} tried to sign in, but no person has it as a login; nobody was signed in',
        {
          component: 'auth/sign-in',
          provider: label,
          account: email ?? account.externalId,
          issuer: account.issuer,
          externalId: account.externalId,
        }
      );
      return backToSignIn('no-account');
    }
    const actor = await actorAttrs(subject);

    const access = await accessAtSignIn(subject, new Date());
    const session = await createSession(subject, access.roles, SESSION_TTL_SECONDS, access.areas);
    if (!session.ok) {
      logger.error(
        '{actor} could not be signed in through {provider}: no session was created, and they were sent back to the sign-in page',
        { component: 'auth/sign-in', ...actor, provider: label }
      );
      return backToSignIn('failed');
    }
    recordAuditEvent({
      actorSubject: subject,
      action: 'user.signed_in',
      details: { provider },
    });
    logger.info('{actor} finished signing in through {provider}; sent to {redirect}', {
      component: 'auth/sign-in',
      ...actor,
      provider: label,
      redirect,
    });

    const response = NextResponse.redirect(new URL(redirect, origin.val));
    response.cookies.set(
      sessionCookieName(),
      session.val.id,
      sessionCookieOptions(SESSION_TTL_SECONDS)
    );
    backFromProvider(response);
    return response;
  } catch (error) {
    logger.error(
      'a sign-in through {provider} failed with an unexpected error; nobody was signed in and they were sent back to the sign-in page: {error}',
      {
        component: 'auth/sign-in',
        provider: label,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return backToSignIn('failed');
  }
}
