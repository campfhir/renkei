/**
 * A project's deliverables: add one under a milestone (whoever changes
 * the plan). It is nobody's unless it names someone on the project who
 * does work.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { ownerRefusal } from '@/lib/projects/projects';
import { readDeliverable } from '@/lib/projects/requests';
import { canChangePlan } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canChangePlan(ready.access.role))
    return jsonError(
      403,
      'read-only',
      'Only the project manager and product owner change the plan.'
    );
  const read = readDeliverable(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const { milestoneId, ...deliverable } = read.value;
  const refusal = await ownerRefusal(projectId, deliverable.ownerSubject);
  if (refusal) return jsonError(400, 'invalid', refusal);
  const deliverableId = isUuid(milestoneId)
    ? await getDataStore().projects.addDeliverable(projectId, milestoneId, deliverable)
    : null;
  if (!deliverableId) return jsonError(404, 'not-found', 'No such milestone');
  return NextResponse.json({ deliverableId }, { status: 201 });
}
