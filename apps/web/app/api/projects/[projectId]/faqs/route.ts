/**
 * Write an answer into a project's FAQ by hand: `{ question, answer }`
 * (the project manager or product owner). An answer to an ask is kept
 * there from the ask itself.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { addFaq } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(
    await addFaq(actorOf(ready), await readJsonBody(request)),
    (done) => ({ faqId: done.faqId }),
    201
  );
}
