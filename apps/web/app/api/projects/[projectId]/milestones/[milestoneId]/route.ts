/**
 * One milestone: its name, its date, done or open again, and removing
 * it with its deliverables (whoever changes the plan).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { changeMilestone } from '@/lib/projects/acting';
import { canChangePlan } from '@/lib/projects/roles';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; milestoneId: string }> };

const noSuchMilestone = () => jsonError(404, 'not-found', 'No such milestone');
const planOnly = () =>
  jsonError(403, 'read-only', 'Only the project manager and product owner change the plan.');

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
  if (!canChangePlan(ready.access.role)) return planOnly();
  if (!isUuid(milestoneId)) return noSuchMilestone();
  const deleted = await getDataStore().projects.deleteMilestone(projectId, milestoneId);
  return deleted ? NextResponse.json({ ok: true }) : noSuchMilestone();
}
