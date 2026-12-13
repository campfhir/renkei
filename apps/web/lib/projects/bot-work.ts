/**
 * A bot's work on a deliverable, server side: handing it a task and
 * reading back what it answered. The task is an ordinary run of the bot
 * (as a chat's ask is: lib/chat/agent-asks.ts), with its own tools and
 * guardrails on its owner's accounts, plus the project's own tools for
 * that run (`projectOfRun`, packages/agents/src/project-work.ts). Who
 * may ask is bots.ts's.
 */

import { getDataStore, type ProjectBotAskRecord } from '@renkei/db';
import { agentJobsQueue } from '@renkei/queue';
import { agentDefinitionOf } from '@renkei/agents';
import { createAgentRun } from '@renkei/agents/runs';
import { getRunForOwner } from '@/lib/agents/runs-view';
import { askPhaseOf, replyOfAttempts } from '@/lib/chat/agent-ask-view';
import { openText, type ContentCipher } from '@/lib/chat/content-crypto';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { whichAgentOf, whoIs } from '@/lib/log-actor';
import type { BotWorkView } from './bots';

export type AskBotOutcome = { ok: true; runId: string } | { ok: false; error: string };

/**
 * Start the bot on `task` for a deliverable and keep the ask beside it.
 * `task` is what the bot reads (the person's words and what they are
 * part of); `sealed` is the person's words as the project keeps them.
 */
export async function askProjectBot(input: {
  subject: string;
  project: { id: string; name: string };
  deliverable: { id: string; name: string };
  agentId: string;
  task: string;
  sealed: string;
}): Promise<AskBotOutcome> {
  const store = getDataStore();
  const agent = await store.agents.find(input.agentId);
  if (!agent) return { ok: false, error: 'That bot no longer exists.' };
  const person = await getIdentityDisplay(input.subject);
  const from = person?.displayName
    ? `${person.displayName}${person.email ? ` (${person.email})` : ''}`
    : (person?.email ?? input.subject);
  const attrs = {
    component: 'projects/bot-work',
    ...(await whoIs(input.subject)),
    ...(await whichAgentOf({
      agentId: agent.id,
      agentName: agent.name,
      ownerSubject: agent.ownerSubject,
    })),
    project: input.project.name,
    projectId: input.project.id,
    deliverable: input.deliverable.name,
    deliverableId: input.deliverable.id,
  };
  const result = await createAgentRun(
    agentJobsQueue().producer,
    {
      agentId: agent.id,
      ownerSubject: agent.ownerSubject,
      definition: agentDefinitionOf(agent),
      llmModelId: agent.llmModelId,
      triggerId: null,
      triggerKind: 'chat',
      triggeredBySubject: input.subject,
      initialState: {
        message: input.task,
        from,
        chat: `${input.deliverable.name} (${input.project.name})`,
        // What makes this a run on a project: the engine gives it the project's tools.
        project: input.project.id,
        deliverable: input.deliverable.id,
      },
    },
    { log: (line, meta) => logger.debug(line, meta) }
  );
  if (!result.ok) {
    if (result.err.type === 'DB_ERROR' || result.err.type === 'QUEUE_ERROR')
      logger.error(
        '{actor} asked agent "{agent}" of {owner} for work on "{deliverable}" in the project "{project}", but no run was queued: {error}',
        { ...attrs, error: result.err.message ?? result.err.type }
      );
    return {
      ok: false,
      error: result.err.message ?? `${agent.name} could not be started just now.`,
    };
  }
  await store.projects.recordBotAsk({
    runId: result.val.runId,
    projectId: input.project.id,
    deliverableId: input.deliverable.id,
    agentId: agent.id,
    askedBy: input.subject,
    task: input.sealed,
  });
  logger.info(
    '{actor} asked agent "{agent}" of {owner} for work on "{deliverable}" in the project "{project}"',
    { ...attrs, runId: result.val.runId }
  );
  return { ok: true, runId: result.val.runId };
}

async function readWork(
  ask: ProjectBotAskRecord,
  viewer: string,
  cipher: ContentCipher
): Promise<BotWorkView | null> {
  const agent = await getDataStore().agents.find(ask.agentId);
  if (!agent) return null;
  const run = await getRunForOwner(agent.ownerSubject, ask.agentId, ask.runId);
  if (!run) return null;
  const mine = agent.ownerSubject === viewer;
  const owner = mine ? null : await getIdentityDisplay(agent.ownerSubject);
  const read = askPhaseOf(
    run.status,
    run.errorKind,
    agent.name,
    mine ? 'you' : (owner?.displayName ?? owner?.email ?? null)
  );
  return {
    runId: ask.runId,
    agentId: ask.agentId,
    botName: agent.name,
    askedBy: ask.askedBy,
    task: cipher.unavailable ? null : openText(ask.task, cipher),
    phase: read.phase,
    status: read.status,
    reply: replyOfAttempts(run.attempts),
    runPath: mine ? `/agents/${ask.agentId}/runs/${ask.runId}` : null,
    askedAt: ask.createdAt.toISOString(),
  };
}

/** What bots were asked on a deliverable and what they answered, oldest first, as `viewer` sees it. */
export async function loadBotWork(
  projectId: string,
  deliverableId: string,
  viewer: string,
  cipher: ContentCipher
): Promise<BotWorkView[]> {
  const asks = await getDataStore().projects.listBotAsks(projectId, deliverableId);
  const read = await Promise.all(asks.map((ask) => readWork(ask, viewer, cipher)));
  return read.flatMap((work) => (work ? [work] : []));
}
