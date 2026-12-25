/**
 * One risk: PATCH changes what it says, `{ resolve: how it ended }`
 * resolves it and `{ reopen: true }` opens it again (anyone on the
 * project but a stakeholder); DELETE takes it off, as one raised by
 * mistake (the project manager or product owner).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeRisk, removeRisk } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; riskId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, riskId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeRisk(actorOf(ready), riskId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, riskId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await removeRisk(actorOf(ready), riskId));
}
