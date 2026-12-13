/**
 * The Jira and Service Management tickets a deliverable is tied to.
 * Anyone on the project reads them, each as Jira shows it to them
 * (`GET`); whoever changes the plan, or the deliverable's owner, ties
 * another by its key or link (`POST { ticket }`).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { linkTicket, readTickets } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return NextResponse.json(await readTickets(actorOf(ready), deliverableId));
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(
    await linkTicket(actorOf(ready), deliverableId, await readJsonBody(request)),
    (done) => ({ ok: true, key: done.key }),
    201
  );
}
