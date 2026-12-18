/**
 * Agents in chat, server side: a chat hands one of the person's agents a
 * task, the way the person would message a colleague who knows the area,
 * and reads back what it answered.
 *
 * - The task becomes an ordinary agent run (trigger kind 'chat'): the
 *   agent works with its own tools, guardrails and approvals, on its
 *   owner's accounts, exactly as it would from Run now — a chat gives it
 *   no tool it does not already have. The run's opening tells it the
 *   task came from a person in a chat and that its finish_run `result`
 *   is its reply (CHAT_STARTED_TEXT in @renkei/agents/run-prompts).
 * - Who may ask an agent is who may press its Run now: its owner, or
 *   someone it is shared with. A run a grantee starts reads as external
 *   to the act-approval policy, so the owner still accepts what it does.
 * - The ask is kept beside the chat (chat_agent_asks), tied to the
 *   `chat_ask_agent` call that made it: the thread draws the agent's
 *   reply under that call, the chat's next turns read it
 *   (agentAsksBrief), and the run's end notifies whoever asked
 *   (worker-agents' chat-ask-notification.ts).
 * - A chat space names a team (space_agents): its chats offer
 *   those agents first. Anyone may still ask any agent they could run.
 * - A chat has members (chat_members): the bots added to it. Asking a bot
 *   puts it in the chat; the chat's model hands work to members freely
 *   and must ask the person before bringing in anyone else
 *   (agent-ask-tool.ts). A bot at work may hand part of its task to
 *   another member (worker-agents' hand-off tool); that is kept as an ask
 *   of its own, tied to the run that handed it on, and read back under
 *   it (readAsk's `handoffs`).
 */

import { getDataStore, type ChatAgentAskRecord, type SpaceAgentGrants } from '@renkei/db';
import { agentJobsQueue } from '@renkei/queue';
import { agentDefinitionOf } from '@renkei/agents';
import { createAgentRun } from '@renkei/agents/runs';
import { listAgents } from '@/lib/agents/store';
import { listAgentsSharedWith, resolveAgentUse } from '@/lib/agents/access-grants';
import { getRunForOwner } from '@/lib/agents/runs-view';
import { readPendingAsk } from '@/lib/agents/pending-ask';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { whichAgent, whoIs, whichAgentOf } from '@/lib/log-actor';
import { isUuid } from '@/lib/uuid';
import {
  CHAT_ADD_BOT_TOOL,
  CHAT_ASK_AGENT_TOOL,
  CHAT_LIST_BOTS_TOOL,
  NO_ASKS_FROM_PAGE,
  askPhaseOf,
  botCallsOf,
  orderAskable,
  replyOfAttempts,
  type AgentAskView,
  type AskableAgent,
  type ChatAsksFromPage,
  type ChatMember,
  type SpaceTeamMember,
} from './agent-ask-view';
import type { ChatBlock } from './views';

/** How much of a task the agent is handed; the rest is the chat's to summarize. */
export const ASK_TASK_MAX_CHARS = 8_000;
/** How much of what the agent said before in this chat rides along with a new ask. */
const EARLIER_MAX_CHARS = 6_000;
/** How many earlier exchanges with the same agent a new ask carries. */
const EARLIER_ASKS = 3;

/**
 * The agents this person may ask from a chat: those already in `chatId`
 * first, then `spaceId`'s team, then the rest.
 */
export async function listAskableAgents(
  subject: string,
  spaceId: string | null,
  chatId: string | null = null
): Promise<AskableAgent[]> {
  const [own, shared, team, members] = await Promise.all([
    listAgents(subject),
    listAgentsSharedWith(subject),
    spaceId ? getDataStore().chatAgents.listSpaceAgents(spaceId) : Promise.resolve([]),
    chatId ? getDataStore().chatAgents.listMembers(chatId) : Promise.resolve([]),
  ]);
  const inChat = new Set(members.map((member) => member.agentId));
  const teamOrder = new Map(team.map((member, index) => [member.agentId, index]));
  const askable: AskableAgent[] = [
    ...own
      .filter((agent) => agent.enabled)
      .map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        ownerName: null,
        onTeam: teamOrder.has(agent.id),
        inChat: inChat.has(agent.id),
      })),
    ...shared
      .filter((listing) => listing.agent.enabled)
      .map((listing) => ({
        id: listing.agent.id,
        name: listing.agent.name,
        description: listing.agent.description,
        ownerName: listing.ownerName ?? listing.ownerEmail ?? 'someone else',
        onTeam: teamOrder.has(listing.agent.id),
        inChat: inChat.has(listing.agent.id),
      })),
  ];
  // The team in the order it was put together; orderAskable keeps it.
  askable.sort((a, b) => (teamOrder.get(a.id) ?? 0) - (teamOrder.get(b.id) ?? 0));
  return orderAskable(askable);
}

export type AskAgentOutcome =
  { ok: true; runId: string; agentName: string } | { ok: false; message: string };

/**
 * Hand an agent a task from a chat: start its run and keep the ask.
 * `message` is what the model (or the person) wrote for the agent; the
 * refusal messages are written for the chat's model to relay.
 */
export async function askAgent(input: {
  subject: string;
  chat: { id: string; title: string | null };
  toolUseId: string;
  agentId: string;
  message: string;
}): Promise<AskAgentOutcome> {
  const message = input.message.trim();
  if (!message) return { ok: false, message: 'Say what you want the bot to do.' };
  if (message.length > ASK_TASK_MAX_CHARS) {
    return {
      ok: false,
      message: `That task is ${message.length.toLocaleString()} characters; keep it under ${ASK_TASK_MAX_CHARS.toLocaleString()} — summarize, and leave out what the bot can look up itself.`,
    };
  }
  const access = isUuid(input.agentId) ? await resolveAgentUse(input.subject, input.agentId) : null;
  if (!access) {
    return {
      ok: false,
      message:
        'No bot with that id is available to this person. Use an id from the bots listed in your instructions.',
    };
  }
  if (!access.agent.enabled) {
    return {
      ok: false,
      message: `${access.agent.name} is turned off, so it cannot be asked. Its owner can turn it on from its page.`,
    };
  }
  const store = getDataStore();
  const agent = await store.agents.find(input.agentId);
  if (!agent) return { ok: false, message: 'That bot no longer exists.' };

  const [person, earlier] = await Promise.all([
    getIdentityDisplay(input.subject),
    earlierExchanges(input.chat.id, input.agentId, access.ownerSubject),
  ]);
  const from = person?.displayName
    ? `${person.displayName}${person.email ? ` (${person.email})` : ''}`
    : (person?.email ?? input.subject);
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
        message,
        from,
        ...(input.chat.title ? { chat: input.chat.title } : {}),
        ...(earlier ? { earlier } : {}),
      },
    },
    { log: (line, meta) => logger.debug(line, meta) }
  );
  if (!result.ok) {
    if (result.err.type === 'DB_ERROR' || result.err.type === 'QUEUE_ERROR') {
      logger.error(
        '{actor} asked agent "{agent}" of {owner} for something from a chat, but no run was queued: {error}',
        {
          component: 'chat/agent-asks',
          ...(await whoIs(input.subject)),
          ...(await whichAgentOf({
            agentId: agent.id,
            agentName: agent.name,
            ownerSubject: agent.ownerSubject,
          })),
          chatId: input.chat.id,
          error: result.err.message ?? result.err.type,
        }
      );
    }
    return {
      ok: false,
      message: result.err.message ?? `${agent.name} could not be started just now.`,
    };
  }
  await store.chatAgents.recordAsk({
    runId: result.val.runId,
    chatId: input.chat.id,
    toolUseId: input.toolUseId,
    agentId: agent.id,
    askedBy: input.subject,
  });
  logger.info('{actor} asked agent "{agent}" of {owner} for something from the chat "{chat}"', {
    component: 'chat/agent-asks',
    ...(await whoIs(input.subject)),
    ...(await whichAgentOf({
      agentId: agent.id,
      agentName: agent.name,
      ownerSubject: agent.ownerSubject,
    })),
    chatId: input.chat.id,
    chat: input.chat.title || 'New chat',
    runId: result.val.runId,
  });
  return { ok: true, runId: result.val.runId, agentName: agent.name };
}

/** The call id the worker keeps a hand-off under when its answer goes back to the bot (worker-agents teammates.ts). */
const HANDBACK_CALL = 'handback:';

/**
 * One ask, read: the run's state and, once it has one, the agent's reply,
 * with what it handed on to other bots in the chat (one level: a
 * hand-off's own hand-offs show on its own card's run, not here).
 */
export async function readAsk(
  ask: ChatAgentAskRecord,
  /** Who is looking: a waiting task names its owner to them, and only who may open the task gets its page. */
  viewer: string,
  withHandoffs = true,
  /** For a hand-off: the bot that handed the task over. */
  handedBy: string | null = null
): Promise<AgentAskView | null> {
  const store = getDataStore();
  const found = await store.agents.find(ask.agentId);
  if (!found) return null;
  const run = await getRunForOwner(found.ownerSubject, ask.agentId, ask.runId);
  if (!run) return null;
  const viewerIsOwner = found.ownerSubject === viewer;
  const owner = viewerIsOwner ? null : await getIdentityDisplay(found.ownerSubject);
  const ownerName = owner?.displayName ?? owner?.email ?? null;
  const read = askPhaseOf(run.status, run.errorKind, found.name, viewerIsOwner ? 'you' : ownerName);
  // Parked on a person: what it asks goes on the card in the thread, with
  // its buttons when the decision is the viewer's.
  const pending =
    read.phase === 'waiting' && run.errorKind !== 'needs-sign-in'
      ? await readPendingAsk(ask.runId, viewer, {
          subject: found.ownerSubject,
          name: ownerName ?? `${found.name}’s owner`,
        })
      : null;
  // The task's page is the owner's view of it: theirs, and a manager's.
  const mayOpen =
    viewerIsOwner || (await store.agents.findActiveGrant(ask.agentId, viewer))?.access === 'manage';
  const phase = read.phase;
  // A hand-off whose answer went back to the bot that asked (the worker
  // keeps it under a `handback:` call) says who it answered.
  const status =
    handedBy && phase === 'replied' && ask.toolUseId.startsWith(HANDBACK_CALL)
      ? `${found.name} answered ${handedBy}`
      : read.status;
  const handoffs = withHandoffs
    ? (
        await Promise.all(
          (await store.chatAgents.listHandoffs(ask.runId)).map((handoff) =>
            readAsk(handoff, viewer, false, found.name)
          )
        )
      ).flatMap((view) => (view ? [view] : []))
    : [];
  return {
    runId: ask.runId,
    agentId: ask.agentId,
    agentName: found.name,
    phase,
    status,
    reply: replyOfAttempts(run.attempts),
    pending,
    runPath: mayOpen ? `/agents/${ask.agentId}/runs/${ask.runId}` : null,
    askedAt: ask.createdAt.toISOString(),
    finishedAt: run.finishedAt,
    handoffs,
  };
}

/** The ask a call in this chat's thread made, read; null when there is none. */
export async function readAskByCall(
  chatId: string,
  toolUseId: string,
  viewer: string
): Promise<AgentAskView | null> {
  const ask = await getDataStore().chatAgents.findAskByCall(chatId, toolUseId);
  return ask ? readAsk(ask, viewer) : null;
}

/**
 * The chat page's read-ahead (ChatAsksFromPage): every ask a call in the
 * loaded thread made, read in one pass over the chat's asks rather than a
 * request per card, and the names of the bots still waiting for the
 * person's OK. A call whose ask cannot be read now is left out, and its
 * card asks for itself.
 */
export async function loadChatAsks(
  chat: { id: string; spaceId: string | null },
  messages: readonly { blocks: readonly ChatBlock[] }[],
  viewer: string
): Promise<ChatAsksFromPage> {
  const { answered, unansweredAgentIds } = botCallsOf(messages);
  if (answered.length === 0 && unansweredAgentIds.length === 0) return NO_ASKS_FROM_PAGE;
  const [asks, agents] = await Promise.all([
    answered.length > 0 ? getDataStore().chatAgents.listAsks(chat.id) : Promise.resolve([]),
    unansweredAgentIds.length > 0
      ? listAskableAgents(viewer, chat.spaceId, chat.id)
      : Promise.resolve([]),
  ]);
  const byCall = new Map(asks.map((ask) => [ask.toolUseId, ask]));
  const read = await Promise.all(
    answered.map(async (toolUseId): Promise<[string, AgentAskView | null] | null> => {
      const ask = byCall.get(toolUseId);
      if (!ask) return [toolUseId, null];
      try {
        return [toolUseId, await readAsk(ask, viewer)];
      } catch (error) {
        logger.warn(
          '{actor} opened a chat whose bot answer could not be read with the page ({error}); its card asks for it instead',
          {
            component: 'chat/agent-asks',
            ...(await whoIs(viewer)),
            chatId: chat.id,
            runId: ask.runId,
            error: error instanceof Error ? error.message : String(error),
          }
        );
        return null;
      }
    })
  );
  const wanted = new Set(unansweredAgentIds);
  return {
    asks: Object.fromEntries(read.flatMap((entry) => (entry ? [entry] : []))),
    names: Object.fromEntries(
      agents.filter((agent) => wanted.has(agent.id)).map((agent) => [agent.id, agent.name])
    ),
  };
}

/** What `agentId` was asked and answered earlier in this chat, oldest first, for a new ask. */
async function earlierExchanges(
  chatId: string,
  agentId: string,
  ownerSubject: string
): Promise<string | null> {
  const asks = (await getDataStore().chatAgents.listAsks(chatId))
    .filter((ask) => ask.agentId === agentId)
    .slice(-EARLIER_ASKS);
  const parts: string[] = [];
  for (const ask of asks) {
    const run = await getRunForOwner(ownerSubject, agentId, ask.runId);
    if (!run) continue;
    const state = run.initialState;
    const asked =
      typeof state === 'object' && state !== null && !Array.isArray(state) && 'message' in state
        ? String(state.message)
        : null;
    const reply = replyOfAttempts(run.attempts);
    if (!asked && !reply) continue;
    parts.push(
      `They asked: ${asked ?? '(not recorded)'}\nYou replied: ${reply ?? `(no reply — the run ${run.status})`}`
    );
  }
  if (parts.length === 0) return null;
  const text = parts.join('\n\n');
  return text.length > EARLIER_MAX_CHARS ? `…${text.slice(-EARLIER_MAX_CHARS)}` : text;
}

/** How many of a chat's asks the system prompt reports on. */
const BRIEF_ASKS = 6;
/** How much of one reply the system prompt carries. */
const BRIEF_REPLY_CHARS = 4_000;
/** How many askable agents the system prompt lists. */
const BRIEF_AGENTS = 15;

/**
 * The system prompt's section on agents (request-builder.ts): whom the
 * chat may ask, and what the agents it already asked said — so "now
 * draft the email from that" works the turn after an agent answered.
 * Null when the person has no agent to ask and the chat asked none.
 * `addressedAgentId` is the agent the message was addressed to, when the
 * person may ask it — null otherwise, so nothing is allowed unasked.
 */
export async function agentAsksBrief(input: {
  subject: string;
  chatId: string;
  spaceId: string | null;
  addressedAgentId: string | null;
}): Promise<{ brief: string; addressedAgentId: string | null } | null> {
  const [agents, asks] = await Promise.all([
    listAskableAgents(input.subject, input.spaceId, input.chatId),
    getDataStore().chatAgents.listAsks(input.chatId),
  ]);
  // A bot's hand-off to a teammate is reported under the bot that made it.
  const views = (
    await Promise.all(
      asks
        .filter((ask) => ask.askedByRunId === null)
        .slice(-BRIEF_ASKS)
        .map((ask) => readAsk(ask, input.subject))
    )
  ).flatMap((view) => (view ? [view] : []));
  if (agents.length === 0 && views.length === 0) return null;
  const sections: string[] = [
    `Bots: the person has bots — teammates who each know an area, work in the background with their own tools and approvals, and answer in this chat when done. ` +
      `A bot that is in this chat is yours to hand work to with ${CHAT_ASK_AGENT_TOOL}: do it when the person asks, or when a task clearly belongs to that bot. ` +
      `A bot that is not in this chat has to be added first, and the person decides that: when a task would suit one, say which bot and why in a sentence, then call ${CHAT_ADD_BOT_TOOL} with the bot and the task — the person is asked, and on their yes the bot joins and gets the task. Never add one for something you can simply answer yourself. ` +
      `${CHAT_LIST_BOTS_TOOL} lists every bot the person could bring in and what each does; use it when none of the bots named here fits or when they ask who could help. ` +
      'A bot sees nothing of this chat but what you write: give it the whole task — the goal, the specifics (ids, names, dates), and what a good answer contains. After handing a task over, tell the person in one short sentence that the bot is on it; its reply appears in the chat under its own name when it finishes, so do not wait for it, poll, repeat its answer, or invent it.',
  ];
  const line = (agent: AskableAgent) => {
    const tags = [
      agent.onTeam ? 'on this space’s team' : null,
      agent.ownerName ? `shared by ${agent.ownerName}` : null,
    ].filter(Boolean);
    return `- ${agent.name} (id ${agent.id})${tags.length ? ` — ${tags.join(', ')}` : ''}${agent.description ? `: ${agent.description}` : ''}`;
  };
  const here = agents.filter((agent) => agent.inChat);
  const elsewhere = agents.filter((agent) => !agent.inChat);
  if (here.length > 0) {
    sections.push(
      `Bots in this chat (hand them work with ${CHAT_ASK_AGENT_TOOL}):\n${here.slice(0, BRIEF_AGENTS).map(line).join('\n')}`
    );
  }
  if (elsewhere.length > 0) {
    const room = Math.max(0, BRIEF_AGENTS - here.length);
    const more = elsewhere.length - room;
    sections.push(
      `Bots not in this chat (suggest one, then ${CHAT_ADD_BOT_TOOL}):\n${elsewhere.slice(0, room).map(line).join('\n')}${
        more > 0 ? `\n- …and ${more} more; ${CHAT_LIST_BOTS_TOOL} lists them all.` : ''
      }`
    );
  }
  const addressed = input.addressedAgentId
    ? agents.find((agent) => agent.id === input.addressedAgentId)
    : null;
  if (addressed) {
    sections.push(
      `The person addressed their latest message to ${addressed.name} (id ${addressed.id}). Call ${CHAT_ASK_AGENT_TOOL} with that bot now, passing their request as the task — in their words, with whatever from this chat the bot needs to act on it — then confirm in one short sentence. Do not do the task yourself.`
    );
  }
  if (views.length > 0) {
    const report = (view: AgentAskView, indent: string): string => {
      const reply = view.reply
        ? `\n${indent}  Reply: ${view.reply.length > BRIEF_REPLY_CHARS ? `${view.reply.slice(0, BRIEF_REPLY_CHARS)}…` : view.reply}`
        : '';
      const handed = view.handoffs
        .map(
          (handoff) =>
            `\n${indent}  It handed part of this to ${report(handoff, `${indent}  `).slice(2)}`
        )
        .join('');
      return `- ${view.agentName}, asked ${view.askedAt.slice(0, 16).replace('T', ' ')} UTC: ${view.status}.${reply}${handed}`;
    };
    sections.push(
      `Bots asked in this chat (oldest first; a reply is the bot’s, written to the person, and already shown to them in the chat):\n${views.map((view) => report(view, '')).join('\n')}`
    );
  }
  return { brief: sections.join('\n\n'), addressedAgentId: addressed?.id ?? null };
}

/** The bots in a chat, in the order they joined, as `subject` sees them. */
export async function listChatMembers(subject: string, chatId: string): Promise<ChatMember[]> {
  const store = getDataStore();
  const members: ChatMember[] = [];
  for (const member of await store.chatAgents.listMembers(chatId)) {
    const agent = await store.agents.find(member.agentId);
    if (!agent) continue;
    const [owner, access] = await Promise.all([
      getIdentityDisplay(agent.ownerSubject),
      resolveAgentUse(subject, agent.id),
    ]);
    members.push({
      agentId: agent.id,
      name: agent.name,
      description: agent.description,
      ownerName:
        agent.ownerSubject === subject
          ? 'You'
          : (owner?.displayName ?? owner?.email ?? 'someone else'),
      canAsk: access !== null && agent.enabled,
      addedAt: member.createdAt.toISOString(),
    });
  }
  return members;
}

/** Whether `agentId` is one of the bots in `chatId`. */
export async function isChatMember(chatId: string, agentId: string): Promise<boolean> {
  return (await getDataStore().chatAgents.listMembers(chatId)).some(
    (member) => member.agentId === agentId
  );
}

export type MemberChange =
  { ok: true; agentName: string } | { ok: false; status: 404 | 409; message: string };

/** Add a bot the person may ask to a chat. */
export async function addChatMember(
  subject: string,
  chat: { id: string; title: string | null },
  agentId: string
): Promise<MemberChange> {
  const access = isUuid(agentId) ? await resolveAgentUse(subject, agentId) : null;
  if (!access) return { ok: false, status: 404, message: 'No such bot' };
  const added = await getDataStore().chatAgents.addMember(chat.id, agentId, subject);
  if (!added) {
    return { ok: false, status: 409, message: `${access.agent.name} is already in this chat.` };
  }
  logger.info('{actor} added agent "{agent}" of {owner} to the chat "{chat}"', {
    component: 'chat/agent-asks',
    ...(await whoIs(subject)),
    ...(await whichAgentOf({
      agentId,
      agentName: access.agent.name,
      ownerSubject: access.ownerSubject,
    })),
    chatId: chat.id,
    chat: chat.title || 'New chat',
  });
  return { ok: true, agentName: access.agent.name };
}

/** Take a bot out of a chat. What it already answered there stays in the thread. */
export async function removeChatMember(
  subject: string,
  chat: { id: string; title: string | null },
  agentId: string
): Promise<MemberChange> {
  if (!isUuid(agentId)) return { ok: false, status: 404, message: 'Not in this chat' };
  const removed = await getDataStore().chatAgents.removeMember(chat.id, agentId);
  if (!removed) return { ok: false, status: 404, message: 'Not in this chat' };
  const names = await whichAgent(agentId);
  logger.info('{actor} took agent "{agent}" of {owner} out of the chat "{chat}"', {
    component: 'chat/agent-asks',
    ...(await whoIs(subject)),
    ...names,
    chatId: chat.id,
    chat: chat.title || 'New chat',
  });
  return { ok: true, agentName: typeof names.agent === 'string' ? names.agent : 'The bot' };
}

/** A space's team, in the order it was put together, as `subject` sees it. */
export async function listSpaceTeam(subject: string, spaceId: string): Promise<SpaceTeamMember[]> {
  const store = getDataStore();
  const members = await store.chatAgents.listSpaceAgents(spaceId);
  const team: SpaceTeamMember[] = [];
  for (const member of members) {
    const agent = await store.agents.find(member.agentId);
    if (!agent) continue;
    const [owner, access] = await Promise.all([
      getIdentityDisplay(agent.ownerSubject),
      resolveAgentUse(subject, agent.id),
    ]);
    team.push({
      agentId: agent.id,
      name: agent.name,
      description: agent.description,
      ownerName:
        agent.ownerSubject === subject
          ? 'You'
          : (owner?.displayName ?? owner?.email ?? 'someone else'),
      canAsk: access !== null && agent.enabled,
      mayWrite: member.mayWrite,
      mayUseGit: member.mayUseGit,
    });
  }
  return team;
}

export type TeamChange = { ok: true } | { ok: false; status: 404 | 409; message: string };

/** Put an agent the person may ask on the space's team. */
export async function addToSpaceTeam(
  subject: string,
  spaceId: string,
  agentId: string
): Promise<TeamChange> {
  const access = isUuid(agentId) ? await resolveAgentUse(subject, agentId) : null;
  if (!access) return { ok: false, status: 404, message: 'No such bot' };
  const added = await getDataStore().chatAgents.addSpaceAgent(spaceId, agentId, subject);
  if (!added) {
    return { ok: false, status: 409, message: `${access.agent.name} is already on this team.` };
  }
  logger.info('{actor} put agent "{agent}" of {owner} on a space\'s team', {
    component: 'chat/agent-asks',
    ...(await whoIs(subject)),
    ...(await whichAgentOf({
      agentId,
      agentName: access.agent.name,
      ownerSubject: access.ownerSubject,
    })),
    spaceId,
  });
  return { ok: true };
}

/**
 * Set what a bot on a code space's team may do there beyond reading
 * (any editor may, whoever's bot it is: the grant is the space's).
 */
export async function setSpaceTeamGrants(
  subject: string,
  spaceId: string,
  agentId: string,
  grants: SpaceAgentGrants
): Promise<TeamChange> {
  if (!isUuid(agentId)) return { ok: false, status: 404, message: 'Not on this team' };
  const set = await getDataStore().chatAgents.setSpaceAgentGrants(spaceId, agentId, grants);
  if (!set) return { ok: false, status: 404, message: 'Not on this team' };
  logger.info(
    '{actor} set what agent "{agent}" of {owner} may do in a code space: change files {write}, git {git}',
    {
      component: 'chat/agent-asks',
      ...(await whoIs(subject)),
      ...(await whichAgent(agentId)),
      spaceId,
      write: grants.mayWrite ? 'yes' : 'no',
      git: grants.mayUseGit ? 'yes' : 'no',
    }
  );
  return { ok: true };
}

/** Take an agent off the space's team (any editor may, whoever's agent it is). */
export async function removeFromSpaceTeam(
  subject: string,
  spaceId: string,
  agentId: string
): Promise<TeamChange> {
  if (!isUuid(agentId)) return { ok: false, status: 404, message: 'Not on this team' };
  const removed = await getDataStore().chatAgents.removeSpaceAgent(spaceId, agentId);
  if (!removed) return { ok: false, status: 404, message: 'Not on this team' };
  logger.info('{actor} took agent "{agent}" of {owner} off a space\'s team', {
    component: 'chat/agent-asks',
    ...(await whoIs(subject)),
    ...(await whichAgent(agentId)),
    spaceId,
  });
  return { ok: true };
}
