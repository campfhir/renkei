/**
 * The bots on a project: someone who does work on it brings in a bot of
 * their own (`PUT { agentId, focus }`, `focus` saying what it is there
 * for), and they or the project manager take it off again (`DELETE {
 * agentId }`). `PATCH { lead }` is a person's own rule: work given to
 * them on this project goes straight to one of their bots.
 * lib/projects/bots.ts says who may; a bot taken off stops working on
 * the deliverables it was on.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { bringBot, removeBot, setBotsLead } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await bringBot(actorOf(ready), await readJsonBody(request));
  if (done.ok)
    logger.info('{actor} brought the bot "{bot}" into the project "{project}"', {
      component: 'api/projects',
      ...who(ready.session),
      bot: done.name,
      agentId: done.agentId,
      project: ready.access.project.name,
      projectId,
    });
  return answer(done);
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await setBotsLead(actorOf(ready), await readJsonBody(request));
  if (done.ok)
    logger.info(
      done.lead
        ? '{actor} set their bots to take the lead on work given to them in the project "{project}"'
        : '{actor} stopped their bots taking the lead in the project "{project}"',
      {
        component: 'api/projects',
        ...who(ready.session),
        project: ready.access.project.name,
        projectId,
      }
    );
  return answer(done);
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await removeBot(actorOf(ready), await readJsonBody(request));
  if (done.ok)
    logger.info('{actor} took a bot off the project "{project}"', {
      component: 'api/projects',
      ...who(ready.session),
      project: ready.access.project.name,
      projectId,
    });
  return answer(done);
}
