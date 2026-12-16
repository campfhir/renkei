/**
 * why: name, instructions, toolset and sharing are not changed here. They go
 * through the chat space route this is built on (…/spaces/[spaceId]).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { loadCodeSpaceView } from '@/lib/code/space-view';
import { deleteCodeSpace } from '@/lib/code/spaces';
import { recordAuditEvent } from '@/lib/audit-events';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) return jsonError(404, 'not-found', 'No such space');
  const view = await loadCodeSpaceView(session.subject, spaceId, access);
  if (!view) return jsonError(404, 'not-found', 'No such space');
  return NextResponse.json(view);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const space = await getSpaceRow(spaceId);
  const deleted = space ? await deleteCodeSpace(session.subject, spaceId) : false;
  if (!deleted || !space) return jsonError(404, 'not-found', 'No such space');
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'code.space.deleted',
    targetKind: 'code_space',
    targetLabel: space.name,
    details: { spaceId, repository: space.repo?.fullName ?? null },
  });
  return NextResponse.json({ ok: true });
}
