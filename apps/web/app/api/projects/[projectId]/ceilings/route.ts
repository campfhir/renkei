/**
 * What someone's permissions in the organization allow them to be on a
 * project, for its project manager choosing a role for a person not on
 * it yet (lib/projects/ceiling.ts). People already on it carry this in
 * the project itself.
 *
 *   GET ?subject=… → { allows: ProjectRole[] }
 */

import { NextRequest, NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { heldBy } from '@/lib/held';
import { rolesWithin } from '@/lib/projects/ceiling';
import { canManagePeople } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role)) {
    return jsonError(403, 'refused', 'Only the project manager gives people roles.');
  }
  const subject = request.nextUrl.searchParams.get('subject') ?? '';
  if (!subject) return jsonError(400, 'invalid', 'Say whose.');
  return NextResponse.json({ allows: rolesWithin(await heldBy(subject)) });
}
