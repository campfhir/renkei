/** Take an agent off a chat space's team: the owner or an editor, whoever's agent it is. */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { listSpaceTeam, removeFromSpaceTeam } from '@/lib/chat/agent-asks';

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
