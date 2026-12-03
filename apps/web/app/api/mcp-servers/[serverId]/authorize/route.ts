/**
 * Start the connect flow for one remote MCP server: "let Renkei use this
 * server as me." The server owns authorization, so the person signs in AT
 * the server (lib/mcp-servers/sign-in.ts), and the tokens become their own
 * grant.
 *
 * Only a server that signs each person in has this step. An open server,
 * and one on the organization's credential, are used as they are once the
 * person has added them.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServer, mcpProvider } from '@renkei/connector-mcp';
import { getSessionFromRequest } from '@/lib/session';
import { startMcpSignIn } from '@/lib/mcp-servers/sign-in';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ serverId: string }> }
): Promise<NextResponse> {
  const { serverId } = await params;
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { error: 'Not signed in', error_description: 'Sign in before connecting a server' },
      { status: 401 }
    );
  }
  const server = await getServer(serverId);
  if (!server.ok) {
    logger.error(
      '{actor} asked to connect an MCP server, but the server could not be read from the database; no sign-in was started: {error}',
      {
        component: 'mcp-servers',
        ...who(session),
        serverId,
        error: server.err.message ?? server.err.type,
      }
    );
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
  if (!server.val || !server.val.enabled) {
    return NextResponse.json({ error: 'No such MCP server' }, { status: 404 });
  }
  if (server.val.authMode !== 'oauth') {
    return NextResponse.json({ error: 'This server needs no sign-in' }, { status: 400 });
  }
  return startMcpSignIn(request, session, server.val, mcpProvider(serverId));
}
