/**
 * Talking to a remote MCP server as a person: through the delegate, which
 * holds that person's grant on the server, attaches its token, refreshes it,
 * and refuses any origin but the server's own. This process never sees a
 * token (docs/delegate-key-design.md).
 *
 * A server's tools are listed once per person and cached
 * (`mcp_user_tool_lists`), because registering tools performs no I/O; the
 * cache is refreshed when the person connects, when they ask, and in the
 * background when it has gone stale.
 */

import { delegateRefusal, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import {
  McpAuthRequired,
  McpRemoteError,
  TOOL_LIST_TTL_MS,
  mcpProvider,
  saveToolList,
  withMcpSession,
  type McpCallResult,
  type McpFetch,
  type McpAuthMode,
  type McpListedTool,
  type McpServer,
} from '@renkei/connector-mcp';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';

/** The delegate refusals that mean "this person has to connect (again)". */
const NEEDS_CONNECT = new Set(['NO_GRANT', 'GRANT_REVOKED', 'REFRESH_FAILED', 'GRANT_UNREADABLE']);

/**
 * The delegate's refusals on a server that runs on the organization's
 * credential: nothing the person can reconnect, an admin has to look.
 */
const ORG_CREDENTIAL_FAULTS = new Set([...NEEDS_CONNECT, 'NOT_CONFIGURED']);

export const ORG_CREDENTIAL_MESSAGE =
  'This server uses a credential your organization holds, and that credential is missing or no longer works. Ask an admin to check the server under Admin, MCP servers.';

/** Whose credential a request to the server carries, when the caller knows. */
type Dialed = Pick<McpServer, 'id'> & { authMode?: McpAuthMode };

/**
 * A fetch for one person on one server, with the delegate's refusals made
 * legible. The delegate decides which credential goes out: the person's own
 * grant, or for a server on the organization's credential that one, whoever
 * is asking.
 */
export function mcpFetchFor(
  server: Dialed,
  subject: string,
  options: { timeoutMs?: number } = {}
): McpFetch {
  const fetcher: AuthedFetch = grantFetch({ provider: mcpProvider(server.id), subject }, options);
  return async (url, init) => {
    const response = await fetcher(url, init);
    const refusal = delegateRefusal(response);
    if (refusal === null) return response;
    await response.body?.cancel().catch(() => undefined);
    if (server.authMode === 'org' && ORG_CREDENTIAL_FAULTS.has(refusal)) {
      throw new McpRemoteError(ORG_CREDENTIAL_MESSAGE);
    }
    if (NEEDS_CONNECT.has(refusal)) throw new McpAuthRequired(null);
    if (refusal === 'NEEDS_DELEGATION') {
      throw new McpRemoteError('Sign in to Renkei again, then retry; your connections are locked.');
    }
    throw new McpRemoteError(`The connection to the MCP server was refused (${refusal}).`);
  };
}

export type ListOutcome =
  | { ok: true; tools: McpListedTool[] }
  | { ok: false; reason: 'auth_required' | 'failed'; message: string };

/** The server's current tools for this person, straight from the server. */
export async function listRemoteTools(server: McpServer, subject: string): Promise<ListOutcome> {
  try {
    const tools = await withMcpSession(
      {
        url: server.url,
        transport: server.transport,
        fetch: mcpFetchFor(server, subject),
        timeoutMs: 20_000,
      },
      (session) => session.listTools()
    );
    return { ok: true, tools };
  } catch (error) {
    if (error instanceof McpAuthRequired) {
      return { ok: false, reason: 'auth_required', message: 'Connect this server again.' };
    }
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : 'Could not list the server’s tools.',
    };
  }
}

/** List and cache. A failed listing leaves the previous cache in place. */
export async function refreshToolList(server: McpServer, subject: string): Promise<ListOutcome> {
  const listed = await listRemoteTools(server, subject);
  if (!listed.ok) return listed;
  const saved = await saveToolList(server.id, subject, listed.tools);
  if (!saved.ok) {
    return { ok: false, reason: 'failed', message: 'Could not save the server’s tool list.' };
  }
  invalidateToolCatalogCache(subject);
  return listed;
}

const refreshing = new Set<string>();

/**
 * Refresh without making anyone wait: the next request sees the new list.
 * One refresh per (server, person) at a time, and a failure is only logged.
 */
export function refreshInBackground(server: McpServer, subject: string): void {
  const key = `${server.id}:${subject}`;
  if (refreshing.has(key)) return;
  refreshing.add(key);
  void refreshToolList(server, subject)
    .then(async (outcome) => {
      if (!outcome.ok) {
        logger.warn(
          'the tool list of MCP server {server} could not be refreshed for {actor} ({reason}); the list they had stays: {message}',
          {
            component: 'mcp-servers',
            ...(await whoIs(subject)),
            server: server.slug,
            reason: outcome.reason,
            message: outcome.message,
          }
        );
      }
    })
    .finally(() => refreshing.delete(key));
}

export function isStale(fetchedAt: Date, now = Date.now()): boolean {
  return now - fetchedAt.getTime() > TOOL_LIST_TTL_MS;
}

/** One call on the server, as the person. */
export async function callRemoteTool(
  server: Pick<McpServer, 'id' | 'url' | 'transport'> & { authMode?: McpAuthMode },
  subject: string,
  tool: string,
  args: Record<string, unknown>
): Promise<McpCallResult> {
  return withMcpSession(
    {
      url: server.url,
      transport: server.transport,
      fetch: mcpFetchFor(server, subject),
      timeoutMs: 120_000,
    },
    (session) => session.callTool(tool, args)
  );
}
