/**
 * why: the person signs in at the remote MCP server's own authorization server,
 * which the delegate discovers and, where needed, registers Renkei with
 * (`mcp/prepare`). The callback is the shared `/api/oauth/callback`.
 *
 * security: Authorization Code with PKCE (S256). The resource indicator (RFC
 * 8707) names the MCP server so the token is issued for it alone.
 *
 * invariant: two routes start here and differ only in whose the tokens become,
 * which `pendingProvider` records: a person's own grant
 * (`/api/mcp-servers/<id>/authorize`, `mcp:<id>`), or the organization's
 * credential, signed in once by an admin for everybody
 * (`/api/admin/mcp-servers/<id>/authorize`, `mcp-org:<id>`).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { getDataStore } from '@renkei/db';
import { delegateGrants } from '@renkei/delegate-client';
import type { McpServer } from '@renkei/connector-mcp';
import type { Session } from '@/lib/session';
import { redirectToConsent } from '@/lib/consent-redirect';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function startMcpSignIn(
  request: NextRequest,
  session: Session,
  server: McpServer,
  pendingProvider: string
): Promise<NextResponse> {
  const origin = await getOrigin(request);
  if (!origin.ok) {
    logger.error(
      '{actor} asked to connect the MCP server "{server}", but the app origin could not be resolved; no sign-in was started: {error}',
      {
        component: 'mcp-servers',
        ...who(session),
        serverId: server.id,
        server: server.name,
        error: origin.err.message ?? origin.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }
  const redirectUri = `${origin.val}/api/oauth/callback`;

  const prepared = await delegateGrants().mcpPrepare({ serverId: server.id, redirectUri });
  if (!prepared.ok) {
    logger.warn(
      '{actor} asked to connect the MCP server "{server}", but the delegate could not prepare the sign-in ({reason}); the person saw an error instead of the server\'s sign-in page',
      {
        component: 'mcp-servers',
        ...who(session),
        serverId: server.id,
        server: server.slug,
        reason: prepared.err.type,
        detail: prepared.err.message,
      }
    );
    const status = prepared.err.type === 'NEEDS_CLIENT' ? 409 : 502;
    return NextResponse.json(
      {
        error: `Could not start the connection to ${server.name}`,
        error_description: prepared.err.message ?? prepared.err.type,
      },
      { status }
    );
  }
  if (prepared.val.authMode !== 'oauth') {
    return NextResponse.json({ error: 'This server needs no sign-in' }, { status: 400 });
  }
  const { authorizationEndpoint, clientId, scope, resource } = prepared.val;

  // security: PKCE (RFC 7636). The verifier survives the redirect on the state
  // row.
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: randomUUID(),
    subject: session.subject,
    provider: pendingProvider,
    scopes: scope,
    codeVerifier,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });

  const authUrl = new URL(authorizationEndpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  if (scope) authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('resource', resource);

  // security: bound to this browser: the callback requires the cookie this
  // sets.
  return await redirectToConsent(authUrl, state);
}
