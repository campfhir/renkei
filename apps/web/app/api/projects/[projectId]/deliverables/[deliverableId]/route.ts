/**
 * One deliverable: whoever changes the plan changes anything about it
 * and removes it; a contributor moves their own along, and may take one
 * that is nobody's (lib/projects/roles.ts says which). Handing it in
 * tells whoever signs work off; they make it done, or send it back with
 * a note (`{ sendBack: note }`), and its owner is told either way.
 * `{ helper: agentId | null }` is its owner handing it to one of their
 * bots, which starts on it at once, or taking it back
 * (lib/projects/bots.ts); a deliverable that changes hands loses its
 * bot. The steps themselves are lib/projects/acting.ts's.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { changeDeliverable } from '@/lib/projects/acting';
import { canChangePlan } from '@/lib/projects/roles';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

const noSuchDeliverable = () => jsonError(404, 'not-found', 'No such deliverable');

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(
    await changeDeliverable(actorOf(ready), deliverableId, await readJsonBody(request))
  );
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canChangePlan(ready.access.role))
    return jsonError(
      403,
      'read-only',
      'Only the project manager and product owner change the plan.'
    );
  const deleted =
    isUuid(deliverableId) &&
    (await getDataStore().projects.deleteDeliverable(projectId, deliverableId));
  return deleted ? NextResponse.json({ ok: true }) : noSuchDeliverable();
}
