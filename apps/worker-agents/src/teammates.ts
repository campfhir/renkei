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
 *
 * The organization's bots (@renkei/agents' organization-bot.ts) join in
 * both places under their own rule. One is a teammate of a person's bot,
 * or of a chat, when it is open to the person the work is for, and it
 * then works for that person. One hands work to another of the
 * organization's freely, and to a person's bot only when its own task
 * came from that person's bot: set going by a schedule, an event or a
 * person asking it directly, it never puts a person's bot to work.
 */

import {
  agentAttrsFor,
  getDataStore,
  type AgentRecord,
  type AgentRunExecutionRecord,
  type ChatAgentAskRecord,
} from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import {
  agentDefinitionOf,
  isOpenTo,
  isOrganizationBot,
  mayHandTo,
  otherAsker,
  personAskedFor,
} from '@renkei/agents';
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

/** The part of a run the team's rules read. */
export type TeamRun = Pick<
  AgentRunExecutionRecord,
  'id' | 'agentId' | 'ownerSubject' | 'triggerKind' | 'triggeredBySubject' | 'parentRunId'
>;

/** How far up a chain of hand-offs to look for the person's bot that began it. */
const MAX_CHAIN_WALK = 16;

/**
 * The person the run's work is for: who asked the organization's bot
 * (nobody, on a schedule), and for a person's bot whoever started the
 * task when that was not its owner, else its owner.
 */
export function workingFor(run: TeamRun): string | null {
  if (isOrganizationBot(run.ownerSubject)) return personAskedFor(run);
  return otherAsker(run) ?? run.ownerSubject;
}

/**
 * The person whose bot handed this task to the organization's bot: the
 * nearest person's bot up the chain of hand-offs. Null when the chain
 * starts at an organization's bot, or cannot be walked.
 */
async function handedOnFor(run: TeamRun): Promise<string | null> {
  const runs = getDataStore().agentRuns;
  let parentId = run.parentRunId;
  for (let hops = 0; parentId && hops < MAX_CHAIN_WALK; hops += 1) {
    const parent = await runs.findChainLink(parentId);
    if (!parent) return null;
    if (!isOrganizationBot(parent.ownerSubject)) return parent.ownerSubject;
    parentId = parent.parentRunId;
  }
  return null;
}

/** The run's teammates, the chat's first, then its own; each once. */
export async function loadRunTeam(run: TeamRun, ownTeammates: readonly string[]): Promise<RunTeam> {
  const store = getDataStore();
  const ask = await store.chatAgents.findAskByRun(run.id);
  const chatRow = ask ? await store.chats.get(ask.chatId) : null;
  const chat = ask ? { ask, title: chatRow?.title ?? null } : null;
  const fromPersonsBot = isOrganizationBot(run.ownerSubject) ? await handedOnFor(run) : null;
  const person = workingFor(run);

  /** Whether the admins opened one of the organization's bots to a person. */
  const openTo = async (record: AgentRecord, subject: string | null): Promise<boolean> => {
    if (subject === null) return false;
    const audience = await store.agents.findAudience(record.ownerSubject, record.id);
    if (!audience) return false;
    const held = await store.roles.ofPerson(subject);
    return isOpenTo(audience, { subject, roleIds: held.map((row) => row.roleId) });
  };
  /** The rule between owners, then the audience of an organization's bot a person's work reaches. */
  const mayHand = async (record: AgentRecord): Promise<boolean> => {
    const allowed = mayHandTo({
      fromOwner: run.ownerSubject,
      toOwner: record.ownerSubject,
      handedOnFor: fromPersonsBot,
    });
    if (!allowed || !isOrganizationBot(record.ownerSubject)) return allowed;
    // Between two of the organization's, with nobody asking, the admins' say-so is enough.
    if (isOrganizationBot(run.ownerSubject) && person === null) return true;
    if (!(await openTo(record, person))) return false;
    // A shared bot is no way round the list: its owner must be on it too.
    return isOrganizationBot(run.ownerSubject) || (await openTo(record, run.ownerSubject));
  };

  const teammates: Teammate[] = [];
  const add = async (agentId: string, allowed: (record: AgentRecord) => Promise<boolean>) => {
    if (agentId === run.agentId || teammates.some((mate) => mate.id === agentId)) return;
    const record = await store.agents.find(agentId);
    if (!record || !record.enabled || !(await allowed(record))) return;
    const theirs = record.ownerSubject === run.ownerSubject;
    const owner =
      theirs || isOrganizationBot(record.ownerSubject)
        ? null
        : await store.identities.get(record.ownerSubject);
    teammates.push({
      id: record.id,
      name: record.name,
      description: record.description,
      ownerName: theirs
        ? null
        : isOrganizationBot(record.ownerSubject)
          ? 'the organization'
          : (owner?.displayName ?? owner?.email ?? 'someone else'),
      record,
    });
  };

  if (ask) {
    for (const member of await store.chatAgents.listMembers(ask.chatId)) {
      // Whoever asked must be able to ask this one too: their own, shared
      // with them, or one of the organization's that is open to them. The
      // organization's bot working in the chat keeps its own rule as well.
      await add(member.agentId, async (record) => {
        if (isOrganizationBot(run.ownerSubject) && !(await mayHand(record))) return false;
        if (isOrganizationBot(record.ownerSubject)) return openTo(record, ask.askedBy);
        return (
          record.ownerSubject === ask.askedBy ||
          (await store.agents.findActiveGrant(record.id, ask.askedBy)) !== null
        );
      });
    }
  }
  for (const agentId of ownTeammates) {
    // The say-so of whoever set the bot up covers their own bots and the
    // organization's (the save checks it; one whose owner changed since,
    // or that is no longer open to them, is dropped here).
    await add(agentId, mayHand);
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
  run: TeamRun;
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
            // The organization's bot works for a person or for nobody, and
            // is told which: the person this task has been for all along.
            ...(isOrganizationBot(mate.record.ownerSubject)
              ? { triggeredBySubject: workingFor(run) ?? undefined }
              : {}),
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
