/**
 * A bot speaking in the thread, with no React. The chat handed one of the
 * person's bots a task (chat_ask_agent, or chat_add_bot when the bot was
 * brought in for it: lib/chat/agent-asks.ts), and the bot is drawn as a
 * teammate in the conversation: its face and name, where it stands —
 * waiting for the person's OK, handed over, up next, working, waiting on
 * an approval, answered — its reply as its own message once it has one,
 * the task as it got it, and what it handed on to other bots in the chat.
 * While the bot can still move on its own the card keeps asking; once it
 * has answered (or failed, or was stopped) it stops.
 *
 * agent-ask-card.tsx renders from this and makes the calls. Tested in
 * agent-ask-card.model.test.ts.
 */

import {
  CHAT_ADD_BOT_TOOL,
  askIsLive,
  type AgentAskView,
  type AskableAgent,
} from '@/lib/chat/agent-ask-view';
import type { PendingAsk } from '@/lib/bots/pending-ask';

/** How the call itself stands in the thread (message-list.model.ts's MilestoneState). */
export type AskCallState = 'waiting' | 'pending' | 'done' | 'failed';

export interface AgentAskCardState {
  ask: AgentAskView | null;
  /** The ask could not be read, in words; the card keeps what it last had. */
  error: string | null;
  /** The server has no ask for this call (its run is gone). */
  missing: boolean;
  /** The person just decided an ask on the card: look at the bot now, not in a few seconds. */
  checkNow: boolean;
}

export type AgentAskCardAction =
  | { type: 'loaded'; ask: AgentAskView }
  | { type: 'loadFailed'; message: string; notFound: boolean }
  /** The person approved, declined or answered on the card. */
  | { type: 'decided' };

export const initialAgentAskCard: AgentAskCardState = {
  ask: null,
  error: null,
  missing: false,
  checkNow: false,
};

export function agentAskCardReducer(
  state: AgentAskCardState,
  action: AgentAskCardAction
): AgentAskCardState {
  switch (action.type) {
    case 'loaded':
      return { ask: action.ask, error: null, missing: false, checkNow: false };
    case 'loadFailed':
      return action.notFound
        ? { ...state, missing: true, error: null, checkNow: false }
        : { ...state, error: action.message, checkNow: false };
    case 'decided':
      return { ...state, checkNow: true };
  }
}

/** Whether to ask the server (again): the call went through and the agent may still move. */
export function shouldPoll(call: AskCallState, state: AgentAskCardState): boolean {
  if (call !== 'done' || state.missing) return false;
  if (state.ask === null || askIsLive(state.ask.phase)) return true;
  // It answered, but a bot it handed part of the task to is still at work.
  return state.ask.handoffs.some((handoff) => askIsLive(handoff.phase));
}

/**
 * How long until the card next asks the server, given how often it asks a
 * bot at work: at once the first time and right after the person decided
 * an ask on it, otherwise after the usual wait.
 */
export function nextCheckDelay(state: AgentAskCardState, everyMs: number): number {
  const first = state.ask === null && state.error === null;
  return first || state.checkNow ? 0 : everyMs;
}

/** One bot it handed part of the task to, as a smaller message under its own. */
export interface HandoffView {
  runId: string;
  agentId: string;
  name: string;
  line: string;
  busy: boolean;
  tone: 'neutral' | 'waiting' | 'done' | 'failed';
  reply: string | null;
  /** What it is waiting on a person for, while it is. */
  pending: PendingAsk | null;
  /** Null for a viewer who may not open the task. */
  runPath: string | null;
}

export interface AgentAskCardView {
  /** The bot whose face the card shows; null until it is known who was asked. */
  agentId: string | null;
  /** The card's first line: the bot's name once known. */
  title: string;
  /** What it is doing, or why it stopped. */
  line: string;
  /** Spinner beside the line. */
  busy: boolean;
  tone: 'neutral' | 'waiting' | 'done' | 'failed';
  /** "Scheduler joined the chat": the line over a bot brought in by this call. */
  joined: string | null;
  /** The task as the agent got it. */
  task: string;
  reply: string | null;
  /** What it is waiting on a person for, while it is: drawn as a card under its line. */
  pending: PendingAsk | null;
  /** The task's page, once there is one. */
  runPath: string | null;
  /** "Reply to …": address the composer to this agent. */
  replyTo: AskableAgent | null;
  handoffs: HandoffView[];
}

/** The task the call handed over, from its input. */
export function taskOf(input: unknown): string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return '';
  const record: { task?: unknown } = input;
  return typeof record.task === 'string' ? record.task.trim() : '';
}

/** The bot the call names, from its input. */
export function agentIdOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const record: { agent_id?: unknown } = input;
  return typeof record.agent_id === 'string' && record.agent_id.trim()
    ? record.agent_id.trim()
    : null;
}

function toneOf(phase: AgentAskView['phase']): AgentAskCardView['tone'] {
  if (phase === 'waiting') return 'waiting';
  if (phase === 'failed' || phase === 'stopped') return 'failed';
  return askIsLive(phase) ? 'neutral' : 'done';
}

/**
 * `name` is the tool that made the call: a bot brought in by it
 * (chat_add_bot) is announced as having joined. `known` is the name of
 * the bot the call names, when the thread already knows it — before the
 * person has said yes there is no ask to read it from.
 */
export function agentAskCardView(
  call: {
    name?: string;
    state: AskCallState;
    input: unknown;
    result: { content: string; isError?: boolean } | null;
  },
  state: AgentAskCardState,
  known: string | null = null
): AgentAskCardView {
  const task = taskOf(call.input);
  const adding = call.name === CHAT_ADD_BOT_TOOL;
  const base = {
    agentId: agentIdOf(call.input),
    task,
    reply: null,
    pending: null,
    runPath: null,
    replyTo: null,
    joined: null,
    handoffs: [],
  };
  if (call.state === 'waiting') {
    return {
      ...base,
      title: known ?? (adding ? 'Add a bot to this chat?' : 'Ask a bot?'),
      line: adding
        ? 'Not in this chat yet. Waiting for your OK to add it and hand it this task'
        : 'Waiting for your OK to hand this to a bot',
      busy: false,
      tone: 'waiting',
    };
  }
  if (call.state === 'pending') {
    return {
      ...base,
      title: known ?? 'Asking a bot',
      line: 'Handing the task over…',
      busy: true,
      tone: 'neutral',
    };
  }
  if (call.state === 'failed' || call.result?.isError) {
    return {
      ...base,
      title: known ? `${known} was not asked` : 'The bot was not asked',
      line: call.result?.content.trim() || 'The task could not be handed over.',
      busy: false,
      tone: 'failed',
    };
  }
  const ask = state.ask;
  if (!ask) {
    return {
      ...base,
      title: known ?? 'Asked a bot',
      line: state.missing
        ? 'This bot’s task is no longer there to show.'
        : (state.error ?? 'Checking on it…'),
      busy: !state.missing && state.error === null,
      tone: state.missing ? 'failed' : 'neutral',
    };
  }
  const live = askIsLive(ask.phase);
  return {
    agentId: ask.agentId,
    task,
    title: ask.agentName,
    line: state.error && live ? `${ask.status} · ${state.error}` : ask.status,
    busy: ask.phase === 'queued' || ask.phase === 'working',
    tone: toneOf(ask.phase),
    joined: adding ? `${ask.agentName} joined the chat` : null,
    reply: ask.reply,
    pending: ask.pending,
    runPath: ask.runPath,
    // Once it has answered (or given up), the person can write back to it.
    replyTo: live
      ? null
      : {
          id: ask.agentId,
          name: ask.agentName,
          description: null,
          ownerName: null,
          onTeam: false,
          inChat: true,
        },
    handoffs: ask.handoffs.map((handoff) => ({
      runId: handoff.runId,
      agentId: handoff.agentId,
      name: handoff.agentName,
      line: handoff.status,
      busy: handoff.phase === 'queued' || handoff.phase === 'working',
      tone: toneOf(handoff.phase),
      reply: handoff.reply,
      pending: handoff.pending,
      runPath: handoff.runPath,
    })),
  };
}
