/**
 * why: access tokens issued by /api/mcp/oauth/token were once generated and
 * discarded, leaving the transport with no way to identify its caller. It fell
 * back to "first grant for the tenant", so every user of a tenant acted as the
 * same Atlassian account.
 *
 * security: tokens are persisted as a SHA-256 digest so a database leak does
 * not yield usable bearer credentials.
 */

import { timingSafeEqual } from 'crypto';
import type { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { sha256Hex, generateSecret } from '@renkei/crypto';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

/**
 * security: used for both access tokens and refresh tokens. Neither is ever
 * read back: the server issues the value once and thereafter only checks a
 * presented one against it, so storing a digest costs nothing and means a read
 * of these tables yields no usable credential. Migration 011 covers the
 * reasoning for preferring this over encryption.
 *
 * why: the primitive lives in @renkei/crypto so the agents worker mints tokens
 * with the identical digest.
 */
export function hashToken(token: string): string {
  return sha256Hex(token);
}

/**
 * security: the queries that use these digests already match in the database.
 * This keeps the comparison constant-time if a future change moves the check
 * into application code.
 */
export function digestsMatch(a: unknown, b: unknown): boolean {
  // security: fails closed on anything that is not a string. One argument is
  // always a value read from the database, and a column that is absent or NULL
  // arrives here as undefined: `Buffer.from(undefined)` throws
  // ERR_INVALID_ARG_TYPE, which surfaced at the token endpoint as a 500 rather
  // than as the authentication failure it is.
  if (typeof a !== 'string' || typeof b !== 'string') return false;

  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * security: bearer tokens, refresh tokens and client secrets were once built
 * from `Math.random()`, which is V8's xorshift128+: not a CSPRNG, and its
 * internal state is recoverable from a handful of observed outputs. Since
 * dynamic client registration is open, an attacker could obtain one legitimate
 * token, recover the state, and predict other users' bearer tokens: full use of
 * a victim's Jira grant without ever seeing the Atlassian token, defeating the
 * digest-only storage.
 *
 * why: re-exported from @renkei/crypto, where the agents worker shares it.
 */
export { generateSecret };

export function getBearerToken(request: NextRequest): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;

  const [scheme, ...rest] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer') return null;

  const token = rest.join(' ').trim();
  return token.length > 0 ? token : null;
}

/**
 * security: validation is explicit about the product surface a token
 * authorizes, so a new class of token cannot silently widen an existing token's
 * reach. The values are distinct so each verification site names which classes
 * it accepts; see RENKEI.md's decision log entry on agent-runner tokens.
 *
 * invariant: 'jira' is the MCP-client class, issued through the OAuth
 * authorization server flow. 'agent' is the agent-runner class: minted
 * server-side by the agents worker for the lifetime of one run, never issued
 * through the OAuth AS, never refreshable, and revoked at run end (TTL as
 * backstop). 'widget' is the preview-card class: minted by `confirmWidgetTool`
 * for one `*_confirm` call, allow-listed to that tool, five minutes long.
 *
 * security: 'widget' is the only class the gateway registers app-only tools
 * for. A confirm tool's provenance is the token class, never a description a
 * client may ignore.
 */
export type Application = 'jira' | 'agent' | 'widget';

/**
 * invariant: the chat's widget-card confirm path is the one caller app-only
 * confirm tools exist for.
 */
export function isWidgetConfirmToken(record: Pick<AccessTokenRecord, 'application'>): boolean {
  return record.application === 'widget';
}

export interface AccessTokenRecord {
  subject: string;
  clientId: string;
  scope: string | null;
  application: string;
  /**
   * invariant: the acting agent for 'agent' tokens (migration 040); null
   * otherwise.
   */
  agentId: string | null;
  /**
   * invariant: the caller's renkei roles (migration 091), captured from their
   * browser session when the authorization code was minted and carried forward
   * through every refresh. Empty for tokens issued before this migration, or
   * for an 'agent' token: those never went through the browser authorize step.
   *
   * security: gates must treat empty as "no role", not "unknown".
   */
  roles: string[];
  /**
   * invariant: the only tools this token may see or call (migration 096): an
   * agent run's token names what its steps use. Null means unrestricted, which
   * every MCP-client token and every person-minted run token is.
   */
  toolNames: string[] | null;
  /**
   * invariant: the sandbox scratch space a chat turn's run token stages in
   * (migration 169); null otherwise.
   */
  sandboxScope: string | null;
  /**
   * invariant: the only servers and orgs the token may reach, by connector key
   * (migration 215); null means every one.
   */
  connectorInstances: string[] | null;
  /**
   * invariant: who a run token's task is for when not `subject`, the bot's
   * owner (migration 232); null otherwise.
   */
  askedBy: string | null;
}

export async function storeAccessToken(params: {
  token: string;
  clientId: string;
  subject: string;
  scope: string | null;
  ttlSeconds: number;
  application?: Application;
  roles?: string[];
}): Promise<void> {
  await getDataStore().oauthTokens.insertAccessToken({
    tokenHash: hashToken(params.token),
    clientId: params.clientId,
    subject: params.subject,
    application: params.application ?? 'jira',
    scope: params.scope,
    roles: params.roles ?? [],
    expiresAt: new Date(Date.now() + params.ttlSeconds * 1000),
  });
}

/**
 * security: null for a token that is unknown, expired, or issued for a
 * different tenant. Callers must fail closed on null.
 */
export async function resolveAccessToken(
  token: string,
  application: Application = 'jira'
): Promise<AccessTokenRecord | null> {
  const tokens = getDataStore().oauthTokens;
  const tokenHash = hashToken(token);

  const row = await tokens.findAccessToken(tokenHash, application);
  if (!row) return null;

  // security: the lookup above already matched on the digest; this guards
  // against a non-constant-time comparison sneaking in via a future query
  // change.
  if (!digestsMatch(row.tokenHash, tokenHash)) return null;

  if (row.expiresAt < new Date()) {
    await tokens.deleteAccessToken(tokenHash);
    logger.debug(
      '{actor} presented an expired {application} access token; it was discarded and the call refused',
      {
        component: 'mcp/token',
        ...(await whoIs(row.subject)),
        application,
        clientId: row.clientId,
      }
    );
    return null;
  }

  return {
    subject: row.subject,
    clientId: row.clientId,
    scope: row.scope,
    application: row.application,
    agentId: row.agentId,
    roles: row.roles,
    toolNames: row.toolNames,
    sandboxScope: row.sandboxScope,
    connectorInstances: row.connectorInstances,
    askedBy: row.askedBy,
  };
}

/** vendor: the RFC 6750 challenge for a missing or rejected bearer token. */
export function unauthorizedResponse(origin: string, detail: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32001, message: detail },
      id: null,
    }),
    {
      status: 401,
      headers: {
        'Content-Type': 'application/json',
        // vendor: RFC 9728 says this must be the protected resource metadata
        // document.
        //
        // why: it once pointed at the authorization server metadata, so a
        // client followed it, looked for `authorization_servers`, found none,
        // and never reached the registration endpoint.
        'WWW-Authenticate': `Bearer realm="renkei", error="invalid_token", resource_metadata="${origin}/api/mcp/.well-known/oauth-protected-resource"`,
      },
    }
  );
}
