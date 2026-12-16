/**
 * A bot's work on a deliverable. Anyone on the project reads what it
 * was asked and what it answered (`GET`); the person who brought the
 * bot in asks it for more (`POST { task }`), which starts a run of the
 * bot on their accounts, as asking it in a chat does. What they typed
 * is kept sealed under the project's key.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { askBot } from '@/lib/projects/acting';
import { loadBotWork } from '@/lib/projects/bot-work';
import { projectCipher } from '@/lib/projects/project-keys';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; deliverableId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const cipher = await projectCipher(ready.access.project, ready.session.subject);
  return NextResponse.json({
    work: await loadBotWork(projectId, deliverableId, ready.session.subject, cipher),
  });
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, deliverableId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await askBot(actorOf(ready), deliverableId, await readJsonBody(request));
  return answer(done, ({ runId }) => ({ ok: true, runId }), 201);
}
