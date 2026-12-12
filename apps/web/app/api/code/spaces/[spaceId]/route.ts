/**
 * One code space: its page data (any member — the checkout's state and
 * the environment's names ride along) and its deletion (owner), which
 * takes the checkout and the variables on the sandbox worker with it.
 * Name, instructions, toolset and sharing go through the chat space
 * route it is built on (…/spaces/[spaceId]).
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
    action: 'code.project.deleted',
    targetKind: 'code_project',
    targetLabel: space.name,
    details: { spaceId, repository: space.repo?.fullName ?? null },
  });
  return NextResponse.json({ ok: true });
}
