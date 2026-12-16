/** invariant: taking a ticket off a deliverable does not touch Jira. */

import type { NextRequest } from 'next/server';
import { unlinkTicket } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; deliverableId: string; ticketKey: string }> }
): Promise<Response> {
  const { projectId, deliverableId, ticketKey } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await unlinkTicket(actorOf(ready), deliverableId, ticketKey));
}
