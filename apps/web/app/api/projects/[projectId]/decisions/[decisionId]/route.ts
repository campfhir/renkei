/**
 * One decision: `{ vote }` casts or changes a vote; `{ outcome }` —
 * accept, reject, defer or withdraw — decides it or takes it back
 * (lib/projects/decisions.ts says who may do which, and what each needs
 * said).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeDecision } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; decisionId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, decisionId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await changeDecision(actorOf(ready), decisionId, await readJsonBody(request));
  return answer(done, ({ deliverableId }) => ({ deliverableId }));
}
