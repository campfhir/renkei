import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { randomUUID } from 'crypto';
import { getSessionFromRequest } from '@/lib/session';
import { redirectToConsent } from '@/lib/consent-redirect';
import { getAtlassianApp } from '@/lib/atlassian-app';
import { ATLASSIAN_REQUIRED_SCOPES } from '@/lib/atlassian-scopes';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<NextResponse> {
  let session: Awaited<ReturnType<typeof getSessionFromRequest>> = null;
  try {
    // security: the resulting grant is bound to whoever completes this flow, so
    // the caller must already be signed in. Without this, anyone holding a
    // tenantId could attach their own Atlassian account to that tenant.
    session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        { error: 'Not signed in', error_description: 'Sign in before connecting Jira' },
        { status: 401 }
      );
    }

    // invariant: the org's Atlassian app registration comes from connector
    // config in the database; without one, no Atlassian flow can start.
    const originResult = await getOrigin(request);
    if (!originResult.ok) {
      logger.error(
        '{actor} asked to connect Jira, but the app origin could not be resolved; no sign-in was started: {error}',
        {
          component: 'auth/oauth',
          ...who(session),
          error: originResult.err.message ?? originResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }
    const app = await getAtlassianApp(originResult.val);
    if (!app) {
      return NextResponse.json(
        { error: 'Atlassian connector not configured for this organization' },
        { status: 503 }
      );
    }

    // security: the user may narrow the org's scope ceiling, never widen it.
    // Any requested scope outside the org's configured set is refused here,
    // server-side; the picker UI is convenience, this check is the rule.
    //
    // why: required scopes (offline_access) are appended regardless. A grant
    // without a refresh token dies within the hour and helps nobody.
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

    // security: the state is the CSRF protection.
    const state = randomUUID();
    const nonce = randomUUID();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    // why: the pending state carries the connecting user so the callback knows
    // whose grant to stamp.
    await getDataStore().pendingSignins.create({
      id: randomUUID(),
      state,
      nonce,
      subject: session.subject,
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
    // vendor: required per Atlassian's 3LO docs: always show the consent
    // screen, so a scope change (e.g. narrowed checkboxes) is re-consented
    // rather than silently reusing the previous grant's screen-less approval.
    authUrl.searchParams.append('prompt', 'consent');

    logger.debug('{actor} is being sent to Atlassian to consent to Jira scopes {scopes}', {
      component: 'auth/oauth',
      ...who(session),
      scopes: effectiveScopes,
      clientId: app.clientId,
      redirectUri: app.redirectUri,
      urlLength: authUrl.toString().length,
    });
    // vendor: Atlassian's login and consent chain re-encodes this URL into
    // nested redirects, and their CDN answers 414 around ~4k nested chars,
    // which an ~83-scope union hit in practice. The curated catalog sits well
    // under; this warns before a future catalog grows back into the cliff.
    if (authUrl.toString().length > 2600) {
      logger.warn(
        "The Jira consent URL for {actor} is {length} characters; Atlassian's CDN answers 414 near 4k after its nested re-encoding, so the sign-in may fail if the scope catalog grows further",
        {
          component: 'auth/oauth',
          ...who(session),
          length: authUrl.toString().length,
        }
      );
    }

    // security: bound to this browser: the callback requires the cookie this
    // sets.
    return await redirectToConsent(authUrl, state);
  } catch (error) {
    logger.error(
      '{actor} asked to connect Jira, but the sign-in could not be started; the person saw an error: {error}',
      {
        component: 'auth/oauth',
        ...(session ? who(session) : { actor: '(someone not yet signed in)' }),
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return NextResponse.json({ error: 'Failed to initiate authorization' }, { status: 500 });
  }
}
