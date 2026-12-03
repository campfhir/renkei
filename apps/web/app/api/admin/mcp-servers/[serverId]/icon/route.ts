/**
 * A server's uploaded picture — operator-only. PUT takes the file's bytes
 * as the request body and stores them; DELETE removes them. What the file
 * is comes from its own bytes, never from the name or type the browser
 * sent, and only a picture an icon can be is kept. The picture kept
 * elsewhere (`iconUrl`) is a field of the server's form, not this route:
 * this one is the fallback for where there is none or it does not load.
 */

import { NextRequest, NextResponse } from 'next/server';
import { MAX_ICON_BYTES, getServer, iconTypeOf, setServerIcon } from '@renkei/connector-mcp';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { serverSummary } from '@/lib/mcp-servers/parse';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ serverId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { serverId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_ICON_BYTES) {
    return NextResponse.json(
      { error: 'The picture is too large (256 KB at most).' },
      { status: 413 }
    );
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) {
    return NextResponse.json({ error: 'Send the picture as the request body.' }, { status: 400 });
  }
  if (bytes.byteLength > MAX_ICON_BYTES) {
    return NextResponse.json(
      { error: 'The picture is too large (256 KB at most).' },
      { status: 413 }
    );
  }
  const contentType = iconTypeOf(bytes);
  if (!contentType) {
    return NextResponse.json(
      {
        error: 'That is not a picture an icon can be. Use PNG, SVG, WebP, JPEG, GIF, AVIF or ICO.',
      },
      { status: 415 }
    );
  }

  const saved = await setServerIcon(serverId, { contentType, bytes });
  if (!saved.ok) {
    if (saved.err.type === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    logger.error(
      '{actor} uploaded a picture for an MCP server, but it was not stored; the server keeps the picture it had: {error}',
      {
        component: 'api/admin/mcp-servers/icon',
        ...who(session),
        serverId,
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save the picture' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'mcp.server.updated',
    targetKind: 'mcp-server',
    targetLabel: saved.val.name,
    details: { icon: contentType },
  });
  return NextResponse.json({ server: serverSummary(saved.val) });
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { serverId } = await params;
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const current = await getServer(serverId);
  if (current.ok && !current.val) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const saved = await setServerIcon(serverId, null);
  if (!saved.ok) {
    if (saved.err.type === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    logger.error(
      '{actor} removed the uploaded picture of an MCP server, but it was not removed: {error}',
      {
        component: 'api/admin/mcp-servers/icon',
        ...who(session),
        serverId,
        error: saved.err.message ?? saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not remove the picture' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'mcp.server.updated',
    targetKind: 'mcp-server',
    targetLabel: saved.val.name,
    details: { icon: 'removed' },
  });
  return NextResponse.json({ server: serverSummary(saved.val) });
}
