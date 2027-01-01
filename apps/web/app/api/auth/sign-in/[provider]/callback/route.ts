/**
 * A provider's answer to a sign-in started at `../route.ts`. The account
 * it names is signed in only when a login row says whose it is: an
 * account nobody was given goes back to the sign-in page, told so —
 * unless the sign-in left from an invite's page, whose link makes the
 * account a person and puts them on the project (lib/invites/invites.ts).
 *
 * A sign-in here carries no roles. Roles are what the organization's own
 * provider says of its members, and no other provider speaks for it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs, getDataStore } from '@renkei/db';
import { permissionsAtSignIn } from '@/lib/roles';
import { logger } from '@/lib/logger';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { safeReturnPath } from '@/lib/return-path';
import {
  createSession,
  sessionCookieName,
  sessionCookieOptions,
  getSessionFromRequest,
  SESSION_TTL_SECONDS,
} from '@/lib/session';
import { accountFromGithub, accountFromOidc } from '@/lib/sign-in/external';
import {
  inviteTokenOfPath,
  joinThroughInvite,
  openInvite,
  personForInvitedAccount,
} from '@/lib/invites/invites';
import { linkedUrl, linkLogin, linkProviderFor } from '@/lib/sign-in/linking';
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

  /** Back to Preferences with what came of linking an account. */
  const backToPreferences = (result: string) => {
    const response = NextResponse.redirect(new URL(linkedUrl(result), origin.val));
    backFromProvider(response);
    return response;
  };

  // The person said no at the provider, or closed its page. The provider's
  // `error` is anyone's to send, and all it chooses is to stop: this
  // branch signs nobody in and links nothing. It forgets the round trip
  // this browser itself started (its state cookie must match) and goes
  // back with "cancelled".
  // codeql[js/user-controlled-bypass]
  if (searchParams.get('error')) {
    // The state in the address against the state in this browser's cookie
    // is the check itself: a round trip is forgotten only by the browser
    // that started it.
    // codeql[js/user-controlled-bypass]
    if (state && stateIsThisBrowsers(request, state)) {
      const left = await pendingSignins.findByState(state);
      await pendingSignins.deleteByState(state);
      if (left?.provider === linkProviderFor(provider)) return backToPreferences('cancelled');
    }
    return backToSignIn('cancelled');
  }
  if (!code || !state) {
    return NextResponse.json({ error: 'Missing code or state' }, { status: 400 });
  }

  try {
    const pending = await pendingSignins.findByState(state);
    // A round trip started from Preferences links the account to the person who started it.
    const linking = pending?.provider === linkProviderFor(provider) ? pending.subject : null;
    // A connector's round trip, or another provider's, is not this sign-in's.
    const signingIn = pending?.provider === pendingProviderFor(provider) && !pending.subject;
    if (!pending || !(linking || signingIn)) {
      return NextResponse.json({ error: 'Invalid or expired state' }, { status: 400 });
    }
    const back = linking ? backToPreferences : backToSignIn;
    // Single use, whatever happens next.
    await pendingSignins.deleteByState(state);
    if (pending.expiresAt < new Date()) return back('expired');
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
      return back('unavailable');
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
      return back('failed');
    }
    const { account, email, name } = result.found;
    const now = new Date();

    if (linking) {
      // Only the person who started it, still signed in, gets the account.
      const session = await getSessionFromRequest(request);
      if (!session || session.subject !== linking) return backToPreferences('failed');
      const linked = await linkLogin(linking, account, email, now);
      const actor = await actorAttrs(linking);
      if (linked === 'taken') {
        logger.warn(
          '{actor} tried to link the {provider} account {account}, which is another person’s login; nothing was linked',
          {
            component: 'auth/sign-in',
            ...actor,
            provider: label,
            account: email ?? account.externalId,
          }
        );
        return backToPreferences('taken');
      }
      if (linked === 'linked') {
        recordAuditEvent({
          actorSubject: linking,
          action: 'login.linked',
          details: { provider: label },
        });
        logger.info('{actor} linked the {provider} account {account} to their sign-in', {
          component: 'auth/sign-in',
          ...actor,
          provider: label,
          account: email ?? account.externalId,
        });
      }
      return backToPreferences('linked');
    }

    let subject = await personForExternalLogin(account, email, now);
    // A sign-in that left from an invite's page takes the invite up: the
    // link is what lets an account nobody has yet become a person.
    let landing = redirect;
    const inviteToken = inviteTokenOfPath(redirect);
    if (inviteToken && (await openInvite(inviteToken, now))) {
      subject ??= await personForInvitedAccount(account, email, name, now);
      const joined = await joinThroughInvite(inviteToken, subject, now);
      if (joined.ok) {
        landing = `/projects/${joined.projectId}`;
        if (!joined.already) {
          recordAuditEvent({
            actorSubject: subject,
            action: 'invite.accepted',
            targetKind: 'project',
            targetLabel: joined.projectName,
            details: { projectId: joined.projectId, role: joined.role, provider },
          });
          logger.info(
            '{actor} took up an invite to the project "{project}" as {role}, signing in through {provider}',
            {
              component: 'auth/sign-in',
              ...(await actorAttrs(subject)),
              project: joined.projectName,
              projectId: joined.projectId,
              role: joined.role,
              provider: label,
            }
          );
        }
      }
    }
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

    const permissions = await permissionsAtSignIn(subject, now);
    const session = await createSession(subject, permissions, SESSION_TTL_SECONDS);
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
      redirect: landing,
    });

    const response = NextResponse.redirect(new URL(landing, origin.val));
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
