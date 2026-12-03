/**
 * Sign in to a remote MCP server FOR THE ORGANIZATION — operator-only. The
 * admin walks the server's own sign-in once (lib/mcp-servers/sign-in.ts);
 * the tokens that come back are sealed with the deployment key on the
 * server's row and used for everybody who adds the server. They are the
 * organization's, not this admin's: any admin can sign in again or remove
 * them, and they do not depend on this admin's key or on this admin
 * staying.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServer, mcpOrgPending } from '@renkei/connector-mcp';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { startMcpSignIn } from '@/lib/mcp-servers/sign-in';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ serverId: string }> }
): Promise<NextResponse> {
  const { serverId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const server = await getServer(serverId);
  if (!server.ok) {
    logger.error(
      '{actor} asked to sign the organization in to an MCP server, but the server could not be read from the database; no sign-in was started: {error}',
      {
        component: 'api/admin/mcp-servers/authorize',
        ...who(session),
        serverId,
        error: server.err.message ?? server.err.type,
      }
    );
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
  if (!server.val || !server.val.enabled) {
    return NextResponse.json(
      { error: 'No such MCP server, or it is switched off' },
      { status: 404 }
    );
  }
  if (server.val.authMode !== 'org' || server.val.orgAuthKind !== 'oauth') {
    return NextResponse.json(
      { error: 'This server is not set to sign in for the organization. Save that first.' },
      { status: 400 }
    );
  }
  return startMcpSignIn(request, session, server.val, mcpOrgPending(serverId));
}
