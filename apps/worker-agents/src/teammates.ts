/**
 * Bots working together: who a run's teammates are, and handing one of
 * them part of the task (the engine's `hand_to_teammate`, defined in
 * @renkei/agents' run-prompts).
 *
 * A run has teammates from two places, and nowhere else:
 *
 * - The chat its task came from. When a person asked the bot from a chat
 *   (apps/web/lib/chat/agent-asks.ts), the other bots in that chat are
 *   its teammates — those the person who asked could ask themselves
 *   (their own, or shared with them) and that are switched on. The
 *   person put them in one conversation; a hand-off between them is that
 *   conversation carrying on. It is kept as an ask of the chat, tied to
 *   the run that made it, so the thread draws the teammate's answer
 *   under the bot that handed the work on and the person hears when it
 *   answers, exactly as if they had asked it themselves. It runs as
 *   started by that person, so a bot someone shared with them still
 *   checks with its own owner before it changes anything.
 * - The bots its owner said it works with (the agent's `teammates`),
 *   which are the owner's own. Outside a chat a hand-off to one is a
 *   chained run: it carries the chain's lineage, so a bot never hands
 *   work back to one that is already in the chain, and the chain stops at
 *   the organization's depth limit.
 *
 * A teammate runs with its OWN tools on its OWN owner's accounts — being
 * handed a task gives it nothing it did not have. What one bot tells
 * another is the task text alone.
 */

import {
  agentAttrsFor,
  getDataStore,
  type AgentRecord,
  type AgentRunExecutionRecord,
  type ChatAgentAskRecord,
} from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import { agentDefinitionOf } from '@renkei/agents';
import {
  HANDOFF_TASK_CHARS,
  type HandOffReplyTo,
  type TeammateLine,
} from '@renkei/agents/run-prompts';
import { createAgentRun } from '@renkei/agents/runs';
import { logger } from './logger';

/** A bot this run may hand work to. */
export interface Teammate extends TeammateLine {
  record: AgentRecord;
}

/** The chat a run's task came from, when it came from one. */
export interface RunChat {
  ask: ChatAgentAskRecord;
  title: string | null;
}

export interface RunTeam {
  teammates: Teammate[];
  chat: RunChat | null;
}

/** The run's teammates, the chat's first, then its own; each once. */
export async function loadRunTeam(
  run: Pick<AgentRunExecutionRecord, 'id' | 'agentId' | 'ownerSubject'>,
  ownTeammates: readonly string[]
): Promise<RunTeam> {
  const store = getDataStore();
  const ask = await store.chatAgents.findAskByRun(run.id);
  const chatRow = ask ? await store.chats.get(ask.chatId) : null;
  const chat = ask ? { ask, title: chatRow?.title ?? null } : null;

  const teammates: Teammate[] = [];
  const add = async (agentId: string, allowed: (record: AgentRecord) => Promise<boolean>) => {
    if (agentId === run.agentId || teammates.some((mate) => mate.id === agentId)) return;
    const record = await store.agents.find(agentId);
    if (!record || !record.enabled || !(await allowed(record))) return;
    const owner =
      record.ownerSubject === run.ownerSubject
        ? null
        : await store.identities.get(record.ownerSubject);
    teammates.push({
      id: record.id,
      name: record.name,
      description: record.description,
      ownerName:
        record.ownerSubject === run.ownerSubject
          ? null
          : (owner?.displayName ?? owner?.email ?? 'someone else'),
      record,
    });
  };

  if (ask) {
    for (const member of await store.chatAgents.listMembers(ask.chatId)) {
      // Whoever asked must be able to ask this one too: their own, or shared with them.
      await add(
        member.agentId,
        async (record) =>
          record.ownerSubject === ask.askedBy ||
          (await store.agents.findActiveGrant(record.id, ask.askedBy)) !== null
      );
    }
  }
  for (const agentId of ownTeammates) {
    // The owner's say-so covers only their own bots (the save checks it; a
    // bot whose owner changed since is dropped here).
    await add(agentId, async (record) => record.ownerSubject === run.ownerSubject);
  }
  return { teammates, chat };
}

/** `runId` is the teammate's task, for the bot that waits on its answer. */
export type HandOffOutcome =
  { ok: true; text: string; runId: string; teammate: string } | { ok: false; text: string };

/**
 * The call id a hand-off is kept under beside its chat: `handoff:` when
 * the teammate answers the person, `handback:` when its answer goes back
 * to the bot that handed over (nobody is notified of that one).
 */
export const HANDOFF_CALL = 'handoff:';
export const HANDBACK_CALL = 'handback:';
/** A run parked on a teammate's answer says so here, so its pill does not read "Waiting for you". */
export const AWAITING_TEAMMATE = 'awaiting-teammate';

/**
 * Hand `task` to the teammate with id `teammateId`: start its run, and in
 * a chat keep the hand-off beside the chat. The texts are written for the
 * bot that asked.
 */
export async function handToTeammate(input: {
  producer: QueueProducer;
  run: Pick<AgentRunExecutionRecord, 'id' | 'agentId' | 'ownerSubject'>;
  agentName: string;
  team: RunTeam;
  teammateId: string;
  task: string;
  /** Who the teammate's answer is for: the person, or the bot handing over, which then waits. */
  replyTo: HandOffReplyTo;
  /** The tool call that hands over: one call, one hand-off, however often it is replayed. */
  toolUseId: string;
}): Promise<HandOffOutcome> {
  const { run, team } = input;
  const mate = team.teammates.find((candidate) => candidate.id === input.teammateId);
  if (!mate) {
    return {
      ok: false,
      text:
        team.teammates.length > 0
          ? `No teammate has the id "${input.teammateId}". Yours are: ${team.teammates.map((candidate) => `${candidate.name} (${candidate.id})`).join(', ')}.`
          : 'You have no teammates to hand work to on this run.',
    };
  }
  if (input.task.length > HANDOFF_TASK_CHARS) {
    return {
      ok: false,
      text: `That task is ${input.task.length} characters; keep it under ${HANDOFF_TASK_CHARS} — summarize, and leave out what ${mate.name} can look up itself.`,
    };
  }
  const store = getDataStore();
  const back = input.replyTo === 'me';
  const callId = `${back ? HANDBACK_CALL : HANDOFF_CALL}${input.toolUseId}`;
  if (team.chat) {
    // A replayed turn finds the hand-off it already made.
    const already = await store.chatAgents.findAskByCall(team.chat.ask.chatId, callId);
    if (already) {
      return {
        ok: true,
        text: handedText(mate.name, true),
        runId: already.runId,
        teammate: mate.name,
      };
    }
  }

  const link = await store.agentRuns.findChainLink(run.id);
  const lineage = Array.isArray(link?.lineage)
    ? link.lineage.filter((entry): entry is string => typeof entry === 'string')
    : [];
  const attrs = await agentAttrsFor({
    agentId: mate.record.id,
    agentName: mate.record.name,
    ownerSubject: mate.record.ownerSubject,
  });
  const result = await createAgentRun(
    input.producer,
    {
      agentId: mate.record.id,
      ownerSubject: mate.record.ownerSubject,
      definition: agentDefinitionOf(mate.record),
      llmModelId: mate.record.llmModelId,
      triggerId: null,
      parentRunId: run.id,
      lineage: [...lineage, run.agentId],
      ...(team.chat
        ? {
            triggerKind: 'chat' as const,
            // As the person who asked: their say-so is what the chat's bots act on.
            triggeredBySubject: team.chat.ask.askedBy,
            initialState: {
              message: input.task,
              from: back
                ? `the bot “${input.agentName}”, which is working on a task in the same chat, handed you this part of it and is waiting for your answer to carry on — write your result for that bot, not for the person`
                : `the bot “${input.agentName}”, which is working on a task in the same chat and handed you this part of it`,
              ...(team.chat.title ? { chat: team.chat.title } : {}),
            },
          }
        : {
            triggerKind: 'agent' as const,
            initialState: {
              task: input.task,
              handedBy: input.agentName,
              ...(back ? { replyTo: input.agentName } : {}),
            },
          }),
    },
    { log: (message, meta) => logger.debug(message, { ...attrs, ...meta }) }
  );
  if (!result.ok) {
    const reason =
      result.err.type === 'AGENT_CYCLE'
        ? `${mate.name} already worked earlier in this chain of hand-offs, so the task cannot go back to it.`
        : (result.err.message ?? `${mate.name} could not be started just now.`);
    logger.warn(
      'agent "{agent}" of {owner} was handed a task by the bot "{from}", but no run was queued: {reason}; nothing was handed over',
      { component: 'worker-agents/teammates', ...attrs, from: input.agentName, reason }
    );
    return {
      ok: false,
      text: `${reason} Do that part yourself, or say in your reply that it is still open.`,
    };
  }
  if (team.chat) {
    await store.chatAgents.recordAsk({
      runId: result.val.runId,
      chatId: team.chat.ask.chatId,
      toolUseId: callId,
      agentId: mate.record.id,
      askedBy: team.chat.ask.askedBy,
      askedByRunId: run.id,
    });
  }
  logger.info('agent "{agent}" of {owner} was handed a task by the bot "{from}"', {
    component: 'worker-agents/teammates',
    ...attrs,
    from: input.agentName,
    runId: result.val.runId,
    parentRunId: run.id,
    replyTo: input.replyTo,
    ...(team.chat ? { chatId: team.chat.ask.chatId } : {}),
  });
  return {
    ok: true,
    text: handedText(mate.name, team.chat !== null),
    runId: result.val.runId,
    teammate: mate.name,
  };
}

function handedText(name: string, inChat: boolean): string {
  return inChat
    ? `${name} has the task and is working on it in the background. Its answer goes to the person in the chat, under yours — you will not see it. Say in your reply what you handed to ${name}, and carry on with your own part.`
    : `${name} has the task and is working on it in the background. You will not see its answer: say in your summary what you handed to ${name}, and carry on with your own part.`;
}
