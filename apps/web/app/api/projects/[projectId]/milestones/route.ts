/**
 * A project's milestones: add one at the end of the plan (whoever
 * changes the plan).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { readMilestone } from '@/lib/projects/requests';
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
  const read = readMilestone(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const milestoneId = await getDataStore().projects.addMilestone(projectId, read.value);
  return NextResponse.json({ milestoneId }, { status: 201 });
}
