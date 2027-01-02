import { NextRequest, NextResponse } from 'next/server';
import { permissionsAtSignIn } from '@/lib/roles';
import { logger } from '@/lib/logger';
import { getDataStore, actorFields, actorFrom, type ActorFields } from '@renkei/db';
import { getTenantOidc } from '@/lib/tenant-operations';
import { getOrigin } from '@/lib/get-origin';
import {
  createSession,
  sessionCookieName,
  sessionCookieOptions,
  SESSION_TTL_SECONDS,
} from '@/lib/session';
import {
  identityClaimsFromIdToken,
  hasGroupsOverage,
  upsertIdentity,
  clearIdpGroups,
} from '@/lib/identity';
import { recordAuditEvent } from '@/lib/audit-events';
import { discoverOidc, entraEndpoints, type OidcEndpoints } from '@/lib/sign-in/discovery';
import { verifiedIdToken } from '@/lib/sign-in/id-token';
import { personForOrganizationLogin } from '@/lib/sign-in/logins';
import { safeFetch, assertPublicHttpsUrl, BlockedUrlError } from '@/lib/safe-fetch';
import { verifyIdTokenClaims } from '@/lib/oidc-id-token';
import { safeReturnPath } from '@/lib/return-path';
import { isOrganizationSubject } from '@renkei/user-keys';

interface OIDCTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
}

function isOIDCTokenResponse(data: unknown): data is OIDCTokenResponse {
  if (typeof data !== 'object' || data === null) return false;
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  const obj = data as Record<string, unknown>;
  return (
    typeof obj.access_token === 'string' &&
    typeof obj.token_type === 'string' &&
    typeof obj.expires_in === 'number'
  );
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const pendingSignins = getDataStore().pendingSignins;
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const error = searchParams.get('error');

  if (error) {
    return NextResponse.json({ error: `OIDC error: ${error}` }, { status: 400 });
  }

  if (!code || !state) {
    return NextResponse.json({ error: 'Missing code or state' }, { status: 400 });
  }

  // The person signing in, once the id_token names them — for every line
  // from then on, the catch-all included.
  let signingIn: ActorFields | null = null;
  try {
    // Look up pending OIDC state
    const pendingSignIn = await pendingSignins.findByState(state);

    if (!pendingSignIn) {
      return NextResponse.json({ error: 'Invalid or expired state' }, { status: 400 });
    }

    // Verify state is not expired
    if (pendingSignIn.expiresAt < new Date()) {
      await pendingSignins.deleteByState(state);
      return NextResponse.json({ error: 'State expired' }, { status: 400 });
    }

    // CSRF / session-fixation defense: the state must match the cookie the login
    // route set in THIS browser. A state+code pair captured elsewhere and
    // replayed into a victim's browser carries no matching cookie, so it is
    // rejected here before any session is minted. The cookie is cleared on the
    // response below regardless of outcome.
    const stateCookie = request.cookies.get('oidc_state')?.value;
    if (!stateCookie || stateCookie !== state) {
      await pendingSignins.deleteByState(state);
      logger.warn(
        'a sign-in callback arrived without the state cookie its login step set in the browser; rejected and the state consumed, so nobody was signed in',
        { component: 'auth/oidc' }
      );
      const response = NextResponse.json({ error: 'Invalid state' }, { status: 400 });
      response.cookies.delete('oidc_state');
      return response;
    }

    // Get OIDC config
    const oidcResult = await getTenantOidc();
    if (!oidcResult.ok) {
      logger.error(
        'a sign-in callback could not be served: the OIDC configuration could not be read; nobody was signed in: {error}',
        {
          component: 'auth/oidc',
          error: oidcResult.err.message ?? oidcResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Failed to retrieve OIDC configuration' }, { status: 500 });
    }
    const oidc = oidcResult.val;
    if (!oidc) {
      return NextResponse.json({ error: 'OIDC not configured' }, { status: 400 });
    }

    // The token endpoint and the signing keys, from the IdP's discovery
    // document. SSRF-guarded like the login route: the issuer-derived fetch
    // is constrained to a public https target.
    let endpoints: OidcEndpoints;
    try {
      endpoints = (await discoverOidc(oidc.issuer)) ?? entraEndpoints(oidc.issuer);
    } catch (error) {
      logger.warn(
        "a sign-in callback could not fetch the IdP's discovery document; falling back to the Azure AD v2.0 endpoints: {error}",
        {
          component: 'auth/oidc',
          issuer: oidc.issuer,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      endpoints = entraEndpoints(oidc.issuer);
    }
    const tokenEndpoint = endpoints.tokenEndpoint;

    // Exchange code for token
    const originResult = await getOrigin(request);
    if (!originResult.ok) {
      logger.error(
        'a sign-in callback could not resolve the app origin; nobody was signed in: {error}',
        {
          component: 'auth/oidc',
          error: originResult.err.message ?? originResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Config error' }, { status: 500 });
    }
    const origin = originResult.val;

    // The token endpoint comes from the discovery document (or the issuer
    // fallback) and this request carries the client secret, so it is
    // SSRF-guarded too: the secret must not be POSTed to an internal address a
    // hostile discovery document named.
    try {
      await assertPublicHttpsUrl(tokenEndpoint);
    } catch (tokenUrlError) {
      if (tokenUrlError instanceof BlockedUrlError) {
        logger.error(
          "the IdP's token endpoint {tokenEndpoint} is not an allowed URL, so the sign-in code was not exchanged; nobody was signed in: {error}",
          {
            component: 'auth/oidc',
            tokenEndpoint,
            error: tokenUrlError.message,
          }
        );
        return NextResponse.json({ error: 'Invalid token endpoint' }, { status: 400 });
      }
      throw tokenUrlError;
    }

    // safeFetch, not fetch: a redirect from the token endpoint is re-checked
    // and the socket is dialled at the address the guard verified, so the
    // secret cannot be sent on to an internal host either way.
    let tokenResponse: Response;
    try {
      tokenResponse = await safeFetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: oidc.clientId,
          client_secret: oidc.clientSecret,
          code,
          redirect_uri: `${origin}/api/auth/oidc/callback`,
          // The verifier the login step kept (PKCE); a sign-in begun before
          // the app sent a challenge has none to present.
          ...(pendingSignIn.codeVerifier ? { code_verifier: pendingSignIn.codeVerifier } : {}),
        }).toString(),
      });
    } catch (tokenFetchError) {
      if (tokenFetchError instanceof BlockedUrlError) {
        logger.error(
          "the IdP's token endpoint {tokenEndpoint} is not an allowed URL, so the sign-in code was not exchanged; nobody was signed in: {error}",
          {
            component: 'auth/oidc',
            tokenEndpoint,
            error: tokenFetchError.message,
          }
        );
        return NextResponse.json({ error: 'Invalid token endpoint' }, { status: 400 });
      }
      throw tokenFetchError;
    }

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      logger.warn(
        'the IdP refused to exchange the sign-in code ({status}); nobody was signed in: {detail}',
        {
          component: 'auth/oidc',
          status: tokenResponse.status,
          tokenEndpoint,
          detail: errorText.slice(0, 500),
        }
      );
      return NextResponse.json({ error: 'Failed to exchange code for token' }, { status: 400 });
    }

    const tokenData = await tokenResponse.json();
    if (!isOIDCTokenResponse(tokenData)) {
      return NextResponse.json({ error: 'Invalid token response' }, { status: 400 });
    }

    // The id_token is the only trustworthy source of the user's identity here,
    // and only when the IdP's own key signed it: its claims are read from the
    // verified token, never from one merely decoded. Without it we cannot say
    // who this session belongs to, and a session with no subject would put us
    // back to acting as an arbitrary account.
    const verified = tokenData.id_token
      ? await verifiedIdToken(tokenData.id_token, endpoints.jwksUri)
      : null;
    if (verified && !verified.ok) {
      await pendingSignins.deleteByState(state);
      logger.error(
        "the IdP's id_token did not verify against the keys the IdP publishes at {jwksUri} ({reason}); nobody was signed in",
        { component: 'auth/oidc', jwksUri: endpoints.jwksUri, reason: verified.reason }
      );
      const response = NextResponse.json({ error: 'Invalid id_token' }, { status: 400 });
      response.cookies.delete('oidc_state');
      return response;
    }
    const decoded = verified?.ok ? verified.claims : null;
    const sub = typeof decoded?.sub === 'string' ? decoded.sub : null;

    if (!sub) {
      logger.error(
        "the IdP's id_token carried no sub claim, so there is nobody to sign in; the browser saw an error",
        { component: 'auth/oidc' }
      );
      return NextResponse.json(
        { error: 'Identity provider did not return a subject claim' },
        { status: 400 }
      );
    }
    // `org:` is how the app names what the organization itself holds (a
    // service account's grant). No person may arrive under such a name.
    if (isOrganizationSubject(sub)) {
      logger.error(
        "the IdP's id_token named a subject in the form the app keeps for the organization's own accounts, so nobody was signed in; the browser saw an error",
        { component: 'auth/oidc', subject: sub }
      );
      return NextResponse.json(
        { error: 'Identity provider returned a subject this app cannot sign in' },
        { status: 400 }
      );
    }
    // Named from the claims as presented — the identity row does not exist
    // yet — so every line from here reads as a person, not a subject.
    signingIn = actorFields(
      actorFrom(
        sub,
        typeof decoded?.name === 'string' ? decoded.name : null,
        typeof decoded?.email === 'string' ? decoded.email : null
      )
    );
    let actor = signingIn;

    // Validate the id_token's claims. The signature says the IdP wrote the
    // token; nonce, aud, iss, and exp say it wrote it for this client and this
    // sign-in, which catches replay and token-substitution.
    const claimError = verifyIdTokenClaims(decoded, {
      issuer: oidc.issuer,
      clientId: oidc.clientId,
      nonce: pendingSignIn.nonce,
    });
    if (claimError) {
      await pendingSignins.deleteByState(state);
      logger.error("{actor}'s id_token failed claim validation ({reason}); nobody was signed in", {
        component: 'auth/oidc',
        ...actor,
        reason: claimError,
      });
      const response = NextResponse.json({ error: 'Invalid id_token' }, { status: 400 });
      response.cookies.delete('oidc_state');
      return response;
    }

    // Decode and mint standardized renkei roles from IDP claims
    const userRoles = new Set<string>();
    {
      if (decoded && oidc.roleClaim) {
        const idpClaim = decoded[oidc.roleClaim];

        // Handle both single value string and array of values
        const idpValues = Array.isArray(idpClaim) ? idpClaim : idpClaim ? [idpClaim] : [];

        for (const value of idpValues) {
          if (value === oidc.operatorIdpValue) {
            userRoles.add('renkei-operator');
          }
          if (value === oidc.userIdpValue) {
            userRoles.add('renkei-user');
          }
        }

        // Require user to have at least one renkei role
        if (userRoles.size === 0) {
          logger.warn(
            '{actor} was refused sign-in: no authorized role in IdP claim {roleClaim} ({claim})',
            {
              component: 'auth/oidc',
              ...actor,
              roleClaim: oidc.roleClaim,
              claim: JSON.stringify(idpClaim),
            }
          );
          return NextResponse.json({ error: 'User role not authorized' }, { status: 403 });
        }
      }
    }

    // Which person this is. The first time the IdP vouches for someone they
    // are the subject it names; from then on they are whoever holds that
    // login (lib/sign-in/logins.ts). Fails closed: if the login cannot be
    // read, nobody is signed in rather than somebody as the wrong person.
    const claimedEmail =
      typeof decoded?.email === 'string' && decoded.email.includes('@')
        ? decoded.email.toLowerCase()
        : null;
    const subject = await personForOrganizationLogin(
      { issuer: oidc.issuer, sub, email: claimedEmail },
      new Date()
    );
    if (subject !== sub) {
      signingIn = actorFields(
        actorFrom(subject, typeof decoded?.name === 'string' ? decoded.name : null, claimedEmail)
      );
      actor = signingIn;
    }

    // Recorded only now, after the role check: a sign-in refused above
    // leaves no identity behind for an email lookup to find.
    // Record the identity spine entry (subject → email, plus the groups
    // claim for connector audiences) while the id_token is in hand — the
    // only moment the mapping is trustworthy. Non-fatal: a failed upsert
    // must not break sign-in, and everything downstream that needs the
    // email fails closed without it. No extra scope is requested for
    // groups: it is not a standard OIDC scope, and IdPs emit the claim per
    // app registration (Entra) or claim mapping (Okta, Keycloak).
    //
    // Groups are never assumed. With no groups claim configured the person
    // is in no groups; a token that omits the configured claim puts them
    // in none; and a token whose claims cannot be read forgets the groups
    // recorded at their last sign-in. An audience-scoped connector is open
    // only to someone whose current token names one of its groups.
    const groupsClaim = oidc.groupsClaim || null;
    const identityClaims = decoded ? identityClaimsFromIdToken(decoded, groupsClaim) : null;
    if (decoded && groupsClaim && hasGroupsOverage(decoded, groupsClaim)) {
      // Entra omits the claim past ~200 groups and points at Graph instead.
      // Renkei does not follow the pointer, so this person has no groups on
      // record and every audience-scoped connector is closed to them.
      logger.warn(
        '{actor} is signing in with an id_token that omits the groups claim (groups overage); they are recorded in no groups and audience rules fail closed for them',
        { component: 'auth/oidc', ...actor, groupsClaim }
      );
    }
    if (identityClaims) {
      const recorded = await upsertIdentity(subject, identityClaims);
      if (!recorded.ok) {
        logger.warn(
          '{actor} is signing in, but their identity (email, groups) could not be recorded; gates will fail closed for them: {error}',
          {
            component: 'auth/oidc',
            ...actor,
            error: recorded.err.message ?? recorded.err.type,
          }
        );
      }
    } else {
      logger.warn(
        '{actor} is signing in with an id_token that carries no email claim; gates will fail closed for them',
        {
          component: 'auth/oidc',
          ...actor,
        }
      );
      const forgotten = await clearIdpGroups(subject);
      if (!forgotten.ok) {
        logger.warn(
          "{actor}'s recorded groups could not be cleared after an id_token without readable claims; groups from their last sign-in may remain",
          {
            component: 'auth/oidc',
            ...actor,
          }
        );
      }
    }

    // Delete used state token
    await pendingSignins.deleteByState(state);

    // Get redirect target from cookie; without one, land on the home page.
    const redirect = safeReturnPath(request.cookies.get('oidc_redirect')?.value) ?? '/';

    // Create a server-side session. Subject and roles are stored in the database
    // and never sent to the client; the cookie holds only an opaque id. Previously
    // roles rode in a non-httpOnly unsigned cookie, which anyone could rewrite.
    //
    // The session's lifetime is SESSION_TTL_SECONDS, not the IdP access token's
    // `expires_in` — that token is never used again after this exchange, and
    // tying our own session to its (often hour-long) lifetime made every
    // sign-in expire far sooner than anyone signing in expects.
    // What the provider said becomes roles the person holds, beside the
    // ones an administrator gave them in Renkei (lib/roles.ts).
    const permissions = await permissionsAtSignIn(subject, new Date(), Array.from(userRoles));
    const sessionResult = await createSession(subject, permissions, SESSION_TTL_SECONDS);
    if (!sessionResult.ok && sessionResult.err.type === 'DEACTIVATED') {
      return NextResponse.json(
        { error: 'This account is deactivated. Ask an administrator.' },
        { status: 403 }
      );
    }
    if (!sessionResult.ok) {
      logger.error(
        '{actor} could not be signed in: no session was created, and they saw "Failed to establish session": {error}',
        {
          component: 'auth/oidc',
          ...actor,
          error: sessionResult.err.message ?? sessionResult.err.type,
        }
      );
      return NextResponse.json({ error: 'Failed to establish session' }, { status: 500 });
    }
    recordAuditEvent({ actorSubject: subject, action: 'user.signed_in' });

    logger.info('{actor} finished signing in through {issuer}; sent to {redirect}', {
      component: 'auth/oidc',
      ...actor,
      issuer: oidc.issuer,
      roles: Array.from(userRoles),
      redirect,
    });

    const response = NextResponse.redirect(new URL(redirect, origin));
    response.cookies.set(
      sessionCookieName(),
      sessionResult.val.id,
      sessionCookieOptions(SESSION_TTL_SECONDS)
    );

    // Retire the forgeable cookies from the previous scheme.
    response.cookies.delete('oidc_token');
    response.cookies.delete('oidc_roles');
    response.cookies.delete('oidc_redirect');
    // The one-time CSRF binding cookie has done its job.
    response.cookies.delete('oidc_state');

    return response;
  } catch (error) {
    logger.error(
      'the sign-in{ofWhom} failed with an unexpected error; nobody was signed in and the browser saw "Authentication failed": {error}',
      {
        component: 'auth/oidc',
        ...(signingIn ?? {}),
        ofWhom: signingIn ? ` of ${signingIn.actor}` : '',
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return NextResponse.json({ error: 'Authentication failed' }, { status: 500 });
  }
}
