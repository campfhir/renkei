/**
 * A project's requests: ask for something (anyone on the project). It
 * waits for whoever runs the plan to answer (`[requestId]`).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { sendRequest } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await sendRequest(actorOf(ready), await readJsonBody(request));
  return answer(done, ({ requestId }) => ({ requestId }), 201);
}
