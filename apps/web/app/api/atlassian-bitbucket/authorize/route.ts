import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { randomUUID } from 'crypto';
import { getSessionFromRequest } from '@/lib/session';
import { redirectToConsent } from '@/lib/consent-redirect';
import { getAtlassianBitbucketApp } from '@/lib/atlassian-app';
import { BITBUCKET_REQUIRED_SCOPES } from '@/lib/atlassian-scopes';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/**
 * vendor: the fourth Atlassian app ("Renkei Bitbucket") is a Bitbucket Cloud
 * OAuth consumer, on bitbucket.org rather than the 3LO platform. Bitbucket
 * scopes are fixed on the consumer and the authorize URL takes no scope
 * parameter, so the user's narrowing here is recorded on the pending row (it
 * becomes requested_scopes, which the tool gate intersects with what the
 * token carries) but never travels to Bitbucket.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  let session: Awaited<ReturnType<typeof getSessionFromRequest>> = null;
  try {
    // security: the resulting grant is bound to whoever completes this flow.
    session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Not signed in', error_description: 'Sign in before connecting' },
        { status: 401 }
      );
    }

    const originResult = await getOrigin(request);
    if (!originResult.ok) {
      logger.error(
        '{actor} asked to connect Bitbucket, but the app origin could not be resolved; no sign-in was started: {error}',
        {
          component: 'auth/oauth',
          ...who(session),
          error: originResult.err.message ?? originResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }
    const app = await getAtlassianBitbucketApp(originResult.val);
    if (!app) {
      return NextResponse.json(
        { error: 'Bitbucket connector not configured for this organization' },
        { status: 503 }
      );
    }

    // security: narrowing only: any requested scope outside the org's set is
    // refused.
    const ceiling = new Set(app.scopes.split(/\s+/));
    const requestedParam = new URL(request.url).searchParams.get('scopes');
    let effectiveScopes = app.scopes;
    if (requestedParam) {
      const requested = requestedParam.split(/[\s,+]+/).filter(Boolean);
      const outside = requested.filter((scope) => !ceiling.has(scope));
      if (outside.length > 0) {
        return NextResponse.json(
          { error: `Scopes not allowed by this organization: ${outside.join(', ')}` },
          { status: 400 }
        );
      }
      effectiveScopes = [
        ...requested,
        ...BITBUCKET_REQUIRED_SCOPES.filter((scope) => !requested.includes(scope)),
      ].join(' ');
    }

    const state = randomUUID();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce: randomUUID(),
      subject: session.subject,
      provider: 'atlassian-bitbucket',
      scopes: effectiveScopes,
      expiresAt: expiresAt,
    });

    // vendor: no scope parameter, deliberately. Bitbucket ignores it: the
    // consumer's configured scopes are what the token will carry, whatever is
    // asked.
    const authUrl = new URL('https://bitbucket.org/site/oauth2/authorize');
    authUrl.searchParams.append('client_id', app.clientId);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('state', state);

    logger.debug('{actor} is being sent to Bitbucket to consent to scopes {scopes}', {
      component: 'auth/oauth',
      ...who(session),
      clientId: app.clientId,
      scopes: effectiveScopes,
    });
    // security: bound to this browser: the callback requires the cookie this
    // sets.
    return await redirectToConsent(authUrl, state, app.redirectUri);
  } catch (error) {
    logger.error(
      '{actor} asked to connect Bitbucket, but the sign-in could not be started; the person saw an error: {error}',
      {
        component: 'auth/oauth',
        ...(session ? who(session) : { actor: '(someone not yet signed in)' }),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'Failed to initiate authorization' }, { status: 500 });
  }
}
