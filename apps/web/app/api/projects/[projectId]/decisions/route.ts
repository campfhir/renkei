/**
 * Write something down to be decided on a project: `{ title, detail?,
 * stakeholdersVote? }`. Anyone working on the project may; it opens for
 * votes under the project's rule.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { raiseDecision } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(
    await raiseDecision(actorOf(ready), await readJsonBody(request)),
    (done) => ({ decisionId: done.decisionId }),
    201
  );
}
