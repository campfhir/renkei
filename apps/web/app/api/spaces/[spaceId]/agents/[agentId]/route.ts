/**
 * One bot of a space's team: DELETE takes it off, PATCH sets what it may
 * do in a code space beyond reading (`mayWrite`, `mayUseGit`). The owner
 * or an editor, whoever's bot it is.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { listSpaceTeam, removeFromSpaceTeam, setSpaceTeamGrants } from '@/lib/chat/agent-asks';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; agentId: string }> }
): Promise<Response> {
  const { spaceId, agentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = isUuid(spaceId)
    ? await resolveResourceAccess(session.subject, 'space', spaceId)
    : null;
  if (!access) return jsonError(404, 'not-found', 'No such space');
  if (access.role === 'viewer') {
    return jsonError(403, 'read-only', 'Only the space’s owner and editors can change its team.');
  }
  const removed = await removeFromSpaceTeam(session.subject, spaceId, agentId);
  if (!removed.ok) return jsonError(removed.status, 'not-found', removed.message);
  return NextResponse.json({ team: await listSpaceTeam(session.subject, spaceId) });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; agentId: string }> }
): Promise<Response> {
  const { spaceId, agentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = isUuid(spaceId)
    ? await resolveResourceAccess(session.subject, 'space', spaceId)
    : null;
  if (!access) return jsonError(404, 'not-found', 'No such space');
  if (access.role === 'viewer') {
    return jsonError(403, 'read-only', 'Only the space’s owner and editors can change its team.');
  }
  const body = await readJsonBody(request);
  if (typeof body.mayWrite !== 'boolean' || typeof body.mayUseGit !== 'boolean') {
    return jsonError(
      400,
      'invalid',
      'Say whether the bot may change files, and whether it may use git.'
    );
  }
  const set = await setSpaceTeamGrants(session.subject, spaceId, agentId, {
    mayWrite: body.mayWrite,
    mayUseGit: body.mayUseGit,
  });
  if (!set.ok) return jsonError(set.status, 'not-found', set.message);
  return NextResponse.json({ team: await listSpaceTeam(session.subject, spaceId) });
}
