/**
 * Raise a risk on a project: what could go wrong, how bad it would be
 * and how likely it is (1 to 3 each), what it touches, what is being
 * done and who is watching. Anyone on the project but a stakeholder.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { addRisk } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(
    await addRisk(actorOf(ready), await readJsonBody(request)),
    (done) => ({ riskId: done.riskId }),
    201
  );
}
