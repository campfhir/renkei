/**
 * The draft update: `{ text }` saves it as edited, `{ post: true, text }`
 * posts it to everyone on the project, DELETE throws it away: all for
 * the project manager or product owner. A posted update is the project
 * manager's alone to correct (`{ text, tell? }`) or delete.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeUpdate, discardUpdate } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; updateId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, updateId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeUpdate(actorOf(ready), updateId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, updateId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await discardUpdate(actorOf(ready), updateId));
}
