/**
 * A bot speaking in the thread, with no React. The chat handed one of the
 * person's bots a task (chat_ask_agent, or chat_add_bot when the bot was
 * brought in for it: lib/chat/agent-asks.ts), and the exchange is drawn as
 * two messages of a conversation: the task, addressed "To" the bot, and
 * the bot's own message under it — its face and name, where it stands
 * (waiting for the person's OK, handed over, up next, working, waiting on
 * an approval, answered), its reply once it has one, and what it handed
 * on to other bots in the chat. A long task is cut short until the person
 * asks for the rest.
 *
 * The page reads every ask in the chat as it loads (loadChatAsks), so a
 * bot that has answered is drawn with its answer and the card asks the
 * server nothing. While the bot can still move on its own the card keeps
 * asking; once it has answered (or failed, or was stopped) it stops.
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
import type { BadgeTone } from '@renkei/ui';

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
  /** The server has answered once, with the page or since: the next look waits its turn. */
  checked: boolean;
  /** The person asked to see all of a long task. */
  taskOpen: boolean;
}

export type AgentAskCardAction =
  | { type: 'loaded'; ask: AgentAskView }
  | { type: 'loadFailed'; message: string; notFound: boolean }
  /** The person approved, declined or answered on the card. */
  | { type: 'decided' }
  /** Show more, or Show less, of the task. */
  | { type: 'toggleTask' };

export const initialAgentAskCard: AgentAskCardState = {
  ask: null,
  error: null,
  missing: false,
  checkNow: false,
  checked: false,
  taskOpen: false,
};

/**
 * The card as the page drew it: `fromPage` is what the page read for this
 * call as it loaded — the ask, null when the call went through but there
 * is no ask to read (its run is gone), or undefined when the page did not
 * look (the call came in a turn after the page loaded, or had no answer
 * yet). Whatever the page read, the card does not ask again at once.
 */
export function agentAskCardFromPage(fromPage: AgentAskView | null | undefined): AgentAskCardState {
  if (fromPage === undefined) return initialAgentAskCard;
  return fromPage === null
    ? { ...initialAgentAskCard, missing: true, checked: true }
    : { ...initialAgentAskCard, ask: fromPage, checked: true };
}

export function agentAskCardReducer(
  state: AgentAskCardState,
  action: AgentAskCardAction
): AgentAskCardState {
  switch (action.type) {
    case 'loaded':
      return {
        ...state,
        ask: action.ask,
        error: null,
        missing: false,
        checkNow: false,
        checked: true,
      };
    case 'loadFailed':
      return action.notFound
        ? { ...state, missing: true, error: null, checkNow: false, checked: true }
        : { ...state, error: action.message, checkNow: false, checked: true };
    case 'decided':
      return { ...state, checkNow: true };
    case 'toggleTask':
      return { ...state, taskOpen: !state.taskOpen };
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
 * bot at work: at once the first time (unless the page already read it)
 * and right after the person decided an ask on it, otherwise after the
 * usual wait.
 */
export function nextCheckDelay(state: AgentAskCardState, everyMs: number): number {
  return !state.checked || state.checkNow ? 0 : everyMs;
}

/** A task longer than this many characters, or lines, is cut short until Show more. */
export const TASK_CLAMP_CHARS = 280;
export const TASK_CLAMP_LINES = 4;

/** Whether a task is long enough to be cut short at first. */
export function taskIsLong(task: string): boolean {
  return task.length > TASK_CLAMP_CHARS || task.split('\n').length > TASK_CLAMP_LINES;
}

/** One bot it handed part of the task to, as a smaller message under its own. */
export interface HandoffView {
  runId: string;
  agentId: string;
  name: string;
  line: string;
  busy: boolean;
  tone: 'neutral' | 'waiting' | 'done' | 'failed';
  /** The colour of the pill its line is drawn in. */
  badge: BadgeTone;
  reply: string | null;
  /** What it is waiting on a person for, while it is. */
  pending: PendingAsk | null;
  /** Null for a viewer who may not open the task. */
  runPath: string | null;
}

export interface AgentAskCardView {
  /** The bot whose face the card shows; null until it is known who was asked. */
  agentId: string | null;
  /** The bot's message's first line: its name once known. */
  title: string;
  /** What it is doing, or why it stopped: a pill beside its name. */
  line: string;
  /** Spinner beside the line. */
  busy: boolean;
  tone: 'neutral' | 'waiting' | 'done' | 'failed';
  /** The colour of the line's pill. */
  badge: BadgeTone;
  /** "Scheduler joined the chat": the line over a bot brought in by this call. */
  joined: string | null;
  /** Who the task is addressed to: "To Triage", or "To a bot" before it is known. */
  to: string;
  /** The task as the agent got it. */
  task: string;
  /** Whether the task is cut short (Show more) — false once the person opened it. */
  taskClamped: boolean;
  /** Whether the task has a Show more / Show less at all. */
  taskLong: boolean;
  /** The bot is at work and has nothing to say yet: its message shows it working. */
  working: boolean;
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

/** A phase's pill: at work is blue, waiting on a person amber, answered green, failed red. */
function badgeOf(phase: AgentAskView['phase']): BadgeTone {
  switch (phase) {
    case 'queued':
    case 'working':
      return 'blue';
    case 'waiting':
      return 'amber';
    case 'replied':
      return 'green';
    case 'failed':
    case 'stopped':
      return 'red';
    case 'nothing':
      return 'neutral';
  }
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
  const named = state.ask?.agentName ?? known;
  const taskLong = taskIsLong(task);
  const base = {
    agentId: agentIdOf(call.input),
    to: `To ${named ?? 'a bot'}`,
    task,
    taskLong,
    taskClamped: taskLong && !state.taskOpen,
    working: false,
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
      badge: 'amber',
    };
  }
  if (call.state === 'pending') {
    return {
      ...base,
      title: known ?? 'Asking a bot',
      line: 'Handing the task over…',
      busy: true,
      tone: 'neutral',
      badge: 'neutral',
    };
  }
  if (call.state === 'failed' || call.result?.isError) {
    return {
      ...base,
      title: known ? `${known} was not asked` : 'The bot was not asked',
      line: call.result?.content.trim() || 'The task could not be handed over.',
      busy: false,
      tone: 'failed',
      badge: 'red',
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
      badge: state.missing ? 'red' : 'neutral',
    };
  }
  const live = askIsLive(ask.phase);
  const busy = ask.phase === 'queued' || ask.phase === 'working';
  return {
    ...base,
    agentId: ask.agentId,
    title: ask.agentName,
    line: state.error && live ? `${ask.status} · ${state.error}` : ask.status,
    busy,
    tone: toneOf(ask.phase),
    badge: badgeOf(ask.phase),
    joined: adding ? `${ask.agentName} joined the chat` : null,
    // Nothing said yet and nothing asked of a person: the bot is typing.
    working: busy && !ask.reply,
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
      badge: badgeOf(handoff.phase),
      reply: handoff.reply,
      pending: handoff.pending,
      runPath: handoff.runPath,
    })),
  };
}
