/**
 * A project's updates: write the draft (the project manager or product
 * owner), from the plan and the last days' work, or from `{ text }`.
 * Editing, posting and discarding it are `[updateId]`'s.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { draftUpdate } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await draftUpdate(actorOf(ready), await readJsonBody(request));
  return answer(done, ({ updateId }) => ({ updateId }), 201);
}
