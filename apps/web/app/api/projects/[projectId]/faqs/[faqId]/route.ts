/** One answer in a project's FAQ: PATCH rewords it, DELETE takes it out (the project manager or product owner). */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { changeFaq, removeFaq } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; faqId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, faqId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await changeFaq(actorOf(ready), faqId, await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, faqId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await removeFaq(actorOf(ready), faqId));
}
