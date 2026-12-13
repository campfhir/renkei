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
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { bringBotRefusal, removeBotRefusal } from '@/lib/projects/bots';
import { readBot, readBotFocus, readBotsLead } from '@/lib/projects/requests';
import { projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const body = await readJsonBody(request);
  const agentId = readBot(body);
  if (!agentId) return jsonError(400, 'invalid', 'Say which bot to bring in.');
  const store = getDataStore();
  const me = ready.session.subject;
  const bot = await store.agents.find(agentId, { ownerSubject: me });
  const refusal = bringBotRefusal(ready.access.role, me, bot);
  if (refusal || !bot) return jsonError(403, 'refused', refusal ?? 'No such bot.');
  const focus = readBotFocus(body);
  const added = await store.projects.addBot(projectId, agentId, me, focus ?? null);
  // Already on it: saying again what it is for.
  if (!added && focus !== undefined) await store.projects.setBotFocus(projectId, agentId, focus);
  logger.info('{actor} brought the bot "{bot}" into the project "{project}"', {
    component: 'api/projects',
    ...who(ready.session),
    bot: bot.name,
    agentId,
    project: ready.access.project.name,
    projectId,
  });
  return NextResponse.json({ ok: true });
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const lead = readBotsLead(await readJsonBody(request));
  if (lead === null) return jsonError(400, 'invalid', 'Say whether your bots take the lead.');
  const me = ready.session.subject;
  const refusal = bringBotRefusal(ready.access.role, me, { ownerSubject: me });
  if (refusal) return jsonError(403, 'refused', refusal);
  await getDataStore().projects.setBotsLead(projectId, me, lead);
  logger.info(
    lead
      ? '{actor} set their bots to take the lead on work given to them in the project "{project}"'
      : '{actor} stopped their bots taking the lead in the project "{project}"',
    {
      component: 'api/projects',
      ...who(ready.session),
      project: ready.access.project.name,
      projectId,
    }
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const agentId = readBot(await readJsonBody(request));
  const store = getDataStore();
  const bot = (await store.projects.listBots([projectId])).find((row) => row.agentId === agentId);
  if (!agentId || !bot) return jsonError(404, 'not-found', 'That bot is not on this project.');
  const refusal = removeBotRefusal(ready.access.role, ready.session.subject, bot);
  if (refusal) return jsonError(403, 'refused', refusal);
  await store.projects.removeBot(projectId, agentId);
  logger.info('{actor} took a bot off the project "{project}"', {
    component: 'api/projects',
    ...who(ready.session),
    agentId,
    project: ready.access.project.name,
    projectId,
  });
  return NextResponse.json({ ok: true });
}
