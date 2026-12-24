/**
 * One ask: the project manager or product owner takes it on as a
 * deliverable, answers it (keeping the answer in the FAQ with `faq`),
 * declines it, or puts it to a decision; whoever asked withdraws it.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { answerRequest } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; requestId: string }> }
): Promise<Response> {
  const { projectId, requestId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await answerRequest(actorOf(ready), requestId, await readJsonBody(request));
  return answer(done, ({ deliverableId, decisionId }) => ({ deliverableId, decisionId }));
}
