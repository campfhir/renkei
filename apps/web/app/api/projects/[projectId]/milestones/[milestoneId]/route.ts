/**
 * One milestone: its name, its date, done or open again, its place in
 * the plan (`{ position }`), and removing it with its deliverables
 * (whoever changes the plan).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeMilestone, removeMilestone } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; milestoneId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, milestoneId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeMilestone(actorOf(ready), milestoneId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, milestoneId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await removeMilestone(actorOf(ready), milestoneId));
}
