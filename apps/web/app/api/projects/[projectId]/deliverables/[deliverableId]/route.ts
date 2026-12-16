/**
 * invariant: a deliverable that changes hands loses its bot. The steps
 * themselves are lib/projects/acting.ts's, and lib/projects/roles.ts says who
 * may take which.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeDeliverable, removeDeliverable } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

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
  return answer(await removeDeliverable(actorOf(ready), deliverableId));
}
