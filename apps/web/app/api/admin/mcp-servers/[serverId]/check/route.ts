/**
 * "Check this server" for an admin: is it there, does the credential work,
 * and does it list any tools.
 *
 *   1. Discovery now (and registration, where the server allows it) through
 *      the delegate: a wrong URL, an authorization server Renkei cannot
 *      register with, a client ID or secret still missing, or a server that
 *      turns out to need no sign-in.
 *   2. Then the server is asked for its tools with the credential people
 *      would reach it on: none for an open server, the organization's for a
 *      server on one (a token, a key, a sign-in, or the client's own
 *      credentials, which the delegate fetches a token with here for the
 *      first time). A wrong key shows now, not when the first person tries.
 *      A server each person signs in to is asked only where this admin is
 *      connected to it themselves: there is nobody else's token to use.
 *
 * A server that lists no tools gives a chat nothing to find or call, so the
 * answer says so. What is listed is the list at this moment: nothing here
 * is stored, and each person's own list is kept current as the server
 * changes it (lib/mcp-servers/remote.ts, watch.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { delegateGrants } from '@renkei/delegate-client';
import { connectedServerIds, getServer, type McpServer } from '@renkei/connector-mcp';
import { ORG_CREDENTIAL_MESSAGE, listRemoteTools } from '@/lib/mcp-servers/remote';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { getOrigin } from '@/lib/get-origin';
import { serverSummary } from '@/lib/mcp-servers/parse';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ serverId: string }> }
): Promise<NextResponse> {
  const { serverId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const origin = await getOrigin(request);
  if (!origin.ok) {
    logger.error(
      '{actor} asked to check an MCP server, but the app origin could not be resolved; no check was run: {error}',
      {
        component: 'api/admin/mcp-servers/check',
        ...who(session),
        serverId,
        error: origin.err.message ?? origin.err.type,
      }
    );
    return NextResponse.json({ error: 'Config error' }, { status: 500 });
  }

  const prepared = await delegateGrants().mcpPrepare({
    serverId,
    redirectUri: `${origin.val}/api/oauth/callback`,
    refresh: true,
  });
  const server = await getServer(serverId);
  if (!server.ok || !server.val) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!prepared.ok) {
    return NextResponse.json({
      ok: false,
      problem: prepared.err.type,
      message: prepared.err.message ?? prepared.err.type,
      server: serverSummary(server.val),
    });
  }
  // What discovery just learned (the token endpoint, a registration) is on the row.
  const checked = await getServer(serverId);
  const current = checked.ok && checked.val ? checked.val : server.val;
  const open = prepared.val.authMode === 'none' && prepared.val.open === true;
  return NextResponse.json({
    ok: true,
    open,
    server: serverSummary(current),
    ...(await toolsOf(current, session.subject, open)),
  });
}

/** How many tool names the answer carries; the count is always the whole list. */
const NAMED_TOOLS = 8;

/**
 * The server's tools as the credential people would use lists them, or why
 * they could not be listed. Both null where there is no credential to try:
 * a server each person signs in to, checked by an admin who has not.
 */
async function toolsOf(
  server: McpServer,
  subject: string,
  open: boolean
): Promise<{ tools: { count: number; names: string[] } | null; toolsProblem: string | null }> {
  if (server.authMode === 'oauth' && !open) {
    const connected = await connectedServerIds(subject);
    if (!connected.ok || !connected.val.includes(server.id)) {
      return { tools: null, toolsProblem: null };
    }
  }
  const listed = await listRemoteTools(server, subject);
  if (listed.ok) {
    return {
      tools: {
        count: listed.tools.length,
        names: listed.tools.slice(0, NAMED_TOOLS).map((tool) => tool.name),
      },
      toolsProblem: null,
    };
  }
  if (listed.reason === 'auth_required') {
    return {
      tools: null,
      toolsProblem:
        server.authMode === 'org'
          ? 'The server refused the organization’s credential.'
          : server.authMode === 'none'
            ? 'The server asked for a sign-in, so it is not an open server.'
            : 'The server refused your sign-in; connect it again from the Connectors page.',
    };
  }
  // The delegate had nothing to send: nothing stored, or no token to be had.
  if (listed.message === ORG_CREDENTIAL_MESSAGE) {
    return {
      tools: null,
      toolsProblem:
        server.orgAuthKind === 'client'
          ? 'No token could be obtained with the client ID and secret; check them and the scopes.'
          : 'The organization’s credential is missing or could not be used; enter it again, or sign in again.',
    };
  }
  return { tools: null, toolsProblem: listed.message };
}
