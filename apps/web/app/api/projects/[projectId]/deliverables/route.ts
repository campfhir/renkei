/**
 * A project's deliverables: add one under a milestone (whoever changes
 * the plan). It is nobody's unless it names someone on the project who
 * does work.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { addDeliverable } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await addDeliverable(actorOf(ready), await readJsonBody(request));
  return answer(done, ({ deliverableId }) => ({ deliverableId }), 201);
}
