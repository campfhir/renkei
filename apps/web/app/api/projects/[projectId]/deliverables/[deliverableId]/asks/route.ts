/**
 * A bot's work on a deliverable. Anyone on the project reads what it
 * was asked and what it answered (`GET`); the person who brought the
 * bot in asks it for more (`POST { task }`), which starts a run of the
 * bot on their accounts, as asking it in a chat does. What they typed
 * is kept sealed under the project's key.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { askProjectBot, loadBotWork } from '@/lib/projects/bot-work';
import { askBotRefusal, botTask } from '@/lib/projects/bots';
import { charterInForce } from '@/lib/projects/charter';
import { projectCipher } from '@/lib/projects/project-keys';
import { loadProject } from '@/lib/projects/projects';
import { readBotTask } from '@/lib/projects/requests';
import { projectRequest, projectSeal } from '@/lib/projects/route-support';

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
  const me = ready.session.subject;
  const read = readBotTask(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const project = await loadProject(me, projectId);
  const milestone = project?.milestones.find((item) =>
    item.deliverables.some((deliverable) => deliverable.id === deliverableId)
  );
  const deliverable = milestone?.deliverables.find((item) => item.id === deliverableId);
  if (!project || !milestone || !deliverable)
    return jsonError(404, 'not-found', 'No such deliverable');
  const refusal = askBotRefusal(me, deliverable, project.bots);
  if (refusal || !deliverable.helperAgentId)
    return jsonError(403, 'refused', refusal ?? 'No bot is helping with this deliverable.');
  const sealing = await projectSeal(ready);
  if (!sealing.ok) return sealing.response;
  const asked = await askProjectBot({
    subject: me,
    project,
    deliverable,
    agentId: deliverable.helperAgentId,
    task: botTask({
      ask: read.value,
      person: project.members.find((member) => member.subject === me)?.name ?? 'its owner',
      focus: project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.focus ?? null,
      project,
      charter: charterInForce(project.charters)?.text ?? null,
      milestone: milestone.name,
      deliverable,
    }),
    sealed: sealing.seal(read.value),
  });
  if (!asked.ok) return jsonError(503, 'not-started', `${asked.error} Nothing was asked.`);
  return NextResponse.json({ ok: true, runId: asked.runId }, { status: 201 });
}
