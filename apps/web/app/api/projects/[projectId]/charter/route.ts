/**
 * A new version of a project's charter, as a draft: the first by the
 * project manager or product owner, a change to the one in force by
 * anyone on the project. One version is written at a time
 * (lib/projects/charter.ts has the rules).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { writeCharter } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await writeCharter(actorOf(ready), await readJsonBody(request));
  return answer(done, ({ id }) => ({ id }), 201);
}
