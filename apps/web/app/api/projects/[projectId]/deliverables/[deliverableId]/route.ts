/**
 * One deliverable: whoever changes the plan changes anything about it
 * and removes it; a contributor moves their own along, and may take one
 * that is nobody's (lib/projects/roles.ts says which).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { ownerRefusal } from '@/lib/projects/projects';
import { readDeliverableChange } from '@/lib/projects/requests';
import { canChangePlan, deliverableChangeRefusal } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

const noSuchDeliverable = () => jsonError(404, 'not-found', 'No such deliverable');

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const read = readDeliverableChange(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const store = getDataStore();
  const deliverable = (await store.projects.listDeliverables([projectId])).find(
    (row) => row.id === deliverableId
  );
  if (!deliverable) return noSuchDeliverable();
  const refusal = deliverableChangeRefusal(
    ready.access.role,
    ready.session.subject,
    deliverable,
    read.value
  );
  if (refusal) return jsonError(403, 'refused', refusal);
  if (read.value.ownerSubject) {
    const unfit = await ownerRefusal(projectId, read.value.ownerSubject);
    if (unfit) return jsonError(400, 'invalid', unfit);
  }
  const updated = await store.projects.updateDeliverable(projectId, deliverableId, read.value);
  return updated ? NextResponse.json({ ok: true }) : noSuchDeliverable();
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canChangePlan(ready.access.role))
    return jsonError(
      403,
      'read-only',
      'Only the project manager and product owner change the plan.'
    );
  const deleted =
    isUuid(deliverableId) &&
    (await getDataStore().projects.deleteDeliverable(projectId, deliverableId));
  return deleted ? NextResponse.json({ ok: true }) : noSuchDeliverable();
}
