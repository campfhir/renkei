/**
 * invariant: a version is in force once as many sponsors have said yes as the
 * project asks for, or when the project manager approves on their behalf. An
 * approved version is never changed.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeCharter, withdrawCharter } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; charterId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, charterId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeCharter(actorOf(ready), charterId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, charterId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await withdrawCharter(actorOf(ready), charterId));
}
