/**
 * A project's milestones: add one at the end of the plan (whoever
 * changes the plan).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { addMilestone } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await addMilestone(actorOf(ready), await readJsonBody(request));
  return answer(done, ({ milestoneId }) => ({ milestoneId }), 201);
}
