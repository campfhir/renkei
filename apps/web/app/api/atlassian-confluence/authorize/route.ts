import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { randomUUID } from 'crypto';
import { getSessionFromRequest } from '@/lib/session';
import { redirectToConsent } from '@/lib/consent-redirect';
import { getAtlassianConfluenceApp } from '@/lib/atlassian-app';
import { ATLASSIAN_REQUIRED_SCOPES } from '@/lib/atlassian-scopes';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/**
 * why: the third Atlassian app ("Renkei Confluence") has its own product API
 * and its own dedicated grant, so there is no scope-budget fight with the
 * Jira and JSM apps.
 *
 * security: the user may narrow the org ceiling, never widen it. The pending
 * row records provider and scopes for the shared callback.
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
        '{actor} asked to connect Confluence, but the app origin could not be resolved; no sign-in was started: {error}',
        {
          component: 'auth/oauth',
          ...who(session),
          error: originResult.err.message ?? originResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }
    const app = await getAtlassianConfluenceApp(originResult.val);
    if (!app) {
      return NextResponse.json(
        { error: 'Atlassian Confluence connector not configured for this organization' },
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
        ...ATLASSIAN_REQUIRED_SCOPES.filter((scope) => !requested.includes(scope)),
      ].join(' ');
    }

    const state = randomUUID();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce: randomUUID(),
      subject: session.subject,
      provider: 'atlassian-confluence',
      scopes: effectiveScopes,
      expiresAt: expiresAt,
    });

    const authUrl = new URL('https://auth.atlassian.com/authorize');
    authUrl.searchParams.append('audience', 'api.atlassian.com');
    authUrl.searchParams.append('client_id', app.clientId);
    authUrl.searchParams.append('redirect_uri', app.redirectUri);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('scope', effectiveScopes);
    authUrl.searchParams.append('state', state);
    authUrl.searchParams.append('prompt', 'consent');

    logger.debug('{actor} is being sent to Confluence to consent to scopes {scopes}', {
      component: 'auth/oauth',
      ...who(session),
      clientId: app.clientId,
      scopes: effectiveScopes,
      urlLength: authUrl.toString().length,
    });
    // security: bound to this browser: the callback requires the cookie this
    // sets.
    return await redirectToConsent(authUrl, state);
  } catch (error) {
    logger.error(
      '{actor} asked to connect Confluence, but the sign-in could not be started; the person saw an error: {error}',
      {
        component: 'auth/oauth',
        ...(session ? who(session) : { actor: '(someone not yet signed in)' }),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'Failed to initiate authorization' }, { status: 500 });
  }
}
