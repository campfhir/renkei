/**
 * The indicator above the message box that says something is going on
 * behind the chat: background sub-agents at work, the chat asleep until a
 * set time, or a sub-agent that failed and has not been looked at. A pill
 * of icons and numbers; pressed, it opens a small panel with one row per
 * thing — what each sub-agent is on and how far, when the sleep ends —
 * and the two things the person can do there: stop a sub-agent, and wake
 * the chat now.
 *
 * Pure: the server's answer, the time and the ids a browser remembers as
 * seen all come in as actions or arguments. background-activity.tsx
 * fetches, ticks the clock and renders. Tested in
 * background-activity.model.test.ts.
 */

import type {
  BackgroundAgentView,
  BackgroundSleepView,
  ChatBackgroundView,
} from '@/lib/chat/background-view';
import { toolDoing, type JumpOffer } from './message-list.model';

/** How often the page asks again while there is something to show or a reply is under way. */
export const BACKGROUND_POLL_MS = 4_000;

export interface BackgroundState {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  open: boolean;
  /** Failed sub-agents the person has already looked at, by their call. */
  seen: string[];
  /** The failed ones this opening of the panel is showing, seen or not. */
  viewing: string[];
  /** The press still on its way: a stop of one sub-agent, or the wake. */
  pending: { kind: 'stop'; toolUseId: string } | { kind: 'wake' } | null;
  error: string | null;
}

export type BackgroundAction =
  | { type: 'loaded'; view: ChatBackgroundView }
  | { type: 'seenRestored'; seen: string[] }
  | { type: 'toggled' }
  | { type: 'closed' }
  | { type: 'stopPressed'; toolUseId: string }
  | { type: 'stopped'; toolUseId: string }
  | { type: 'wakePressed' }
  | { type: 'woken' }
  | { type: 'actionFailed'; message: string }
  | { type: 'errorDismissed' };

/** The state a page opens on: what the server found behind the chat as it rendered, or nothing. */
export function initBackground(view?: ChatBackgroundView | null): BackgroundState {
  return {
    agents: view?.agents ?? [],
    sleep: view?.sleep ?? null,
    open: false,
    seen: [],
    viewing: [],
    pending: null,
    error: null,
  };
}

const running = (state: BackgroundState) =>
  state.agents.filter((agent) => agent.status === 'running');

/** The failed sub-agents nobody has looked at yet. */
export function unseenFailed(state: BackgroundState): BackgroundAgentView[] {
  return state.agents.filter(
    (agent) => agent.status === 'failed' && !state.seen.includes(agent.toolUseId)
  );
}

/** The rows of the panel: what is working, then what failed and is being shown. */
export function panelAgents(state: BackgroundState): BackgroundAgentView[] {
  return [
    ...running(state),
    ...state.agents.filter(
      (agent) =>
        agent.status === 'failed' &&
        (!state.seen.includes(agent.toolUseId) || state.viewing.includes(agent.toolUseId))
    ),
  ];
}

/** Whether there is anything to show at all; with nothing, no indicator is drawn. */
export function hasActivity(state: BackgroundState): boolean {
  return running(state).length > 0 || state.sleep !== null || unseenFailed(state).length > 0;
}

/** The panel has something in it. */
function hasRows(state: BackgroundState): boolean {
  return panelAgents(state).length > 0 || state.sleep !== null;
}

function close(state: BackgroundState): BackgroundState {
  return { ...state, open: false, viewing: [], error: null };
}

export function backgroundReducer(
  state: BackgroundState,
  action: BackgroundAction
): BackgroundState {
  switch (action.type) {
    case 'loaded': {
      const next = { ...state, agents: action.view.agents, sleep: action.view.sleep };
      // Everything it showed has ended: the panel goes with it.
      return next.open && !hasRows(next) ? close(next) : next;
    }
    case 'seenRestored':
      return { ...state, seen: [...new Set([...state.seen, ...action.seen])] };
    case 'toggled': {
      if (state.open) return close(state);
      if (!hasRows(state)) return state;
      // Opening is looking: the failures shown now stop counting on the pill.
      const failed = unseenFailed(state).map((agent) => agent.toolUseId);
      return { ...state, open: true, viewing: failed, seen: [...state.seen, ...failed] };
    }
    case 'closed':
      return state.open ? close(state) : state;
    case 'stopPressed':
      if (state.pending) return state;
      return { ...state, pending: { kind: 'stop', toolUseId: action.toolUseId }, error: null };
    case 'stopped': {
      const next = {
        ...state,
        pending: null,
        agents: state.agents.filter((agent) => agent.toolUseId !== action.toolUseId),
      };
      return next.open && !hasRows(next) ? close(next) : next;
    }
    case 'wakePressed':
      if (state.pending || !state.sleep) return state;
      return { ...state, pending: { kind: 'wake' }, error: null };
    case 'woken': {
      const next = { ...state, pending: null, sleep: null };
      return next.open && !hasRows(next) ? close(next) : next;
    }
    case 'actionFailed':
      return { ...state, pending: null, error: action.message };
    case 'errorDismissed':
      return { ...state, error: null };
  }
}

/** Time left until `deadlineAt`: "3:42" under an hour, "1h 05m" from there; "0:00" once it has come. */
export function countdown(deadlineAt: string, now: number): string {
  const left = Math.max(0, Math.ceil((new Date(deadlineAt).getTime() - now) / 1000));
  if (!Number.isFinite(left)) return '0:00';
  const hours = Math.floor(left / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const seconds = left % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export interface PillView {
  /** Sub-agents working now. */
  agents: number;
  /** Failed and not yet looked at. */
  failed: number;
  /** The sleep's time left, or null when the chat is not asleep. */
  sleepLeft: string | null;
  /** What a screen reader hears for the whole pill. */
  label: string;
  /**
   * The way back to the latest message is the pill's first press: the pill
   * sits where the thread's own "Jump to latest" would, so while it is
   * drawn it carries that press, for a reader who has scrolled up — to
   * the agent's new message when it has written since, else to the end.
   */
  jump: JumpOffer;
}

/** What the pill shows, or null when there is nothing to show. `jump`: what the thread offers a reader who scrolled up. */
export function pillView(
  state: BackgroundState,
  now: number,
  jump: JumpOffer = 'none'
): PillView | null {
  if (!hasActivity(state) && !state.open) return null;
  const agents = running(state).length;
  const failed = unseenFailed(state).length;
  const sleepLeft = state.sleep ? countdown(state.sleep.deadlineAt, now) : null;
  const parts = [
    ...(agents > 0 ? [`${agents} background sub-agent${agents === 1 ? '' : 's'} working`] : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(sleepLeft ? [`asleep, ${sleepLeft} left`] : []),
  ];
  return {
    agents,
    failed,
    sleepLeft,
    label: `${parts.length > 0 ? parts.join(', ') : 'Background activity'}. ${
      state.open ? 'Hide details' : 'Show details'
    }`,
    jump,
  };
}

/** A row's heading: its task's number and title. */
export function agentTitle(agent: BackgroundAgentView): string {
  return agent.taskNumber === null ? agent.title : `#${agent.taskNumber} ${agent.title}`;
}

/** A row's second line: how far a working sub-agent is and what it reached for last, or why one failed. */
export function agentLine(agent: BackgroundAgentView): string {
  if (agent.status === 'failed') return agent.error ? `Failed: ${agent.error}` : 'Failed';
  return `${agent.lastTool ? toolDoing(agent.lastTool) : 'Starting'} · step ${agent.steps} of ${agent.maxSteps}`;
}

/** Whether a press may go out: one at a time. */
export function canAct(state: BackgroundState): boolean {
  return state.pending === null;
}

export function stopping(state: BackgroundState, toolUseId: string): boolean {
  return state.pending?.kind === 'stop' && state.pending.toolUseId === toolUseId;
}

export function waking(state: BackgroundState): boolean {
  return state.pending?.kind === 'wake';
}

/**
 * Whether to keep asking the server: only while something is working or
 * asleep. A chat with nothing behind it asks nothing — the page hears of
 * a new sub-agent from the reply's stream, and of a sleep when the reply
 * ends, and asks then. A failure alone is over; nothing more will come.
 */
export function shouldPoll(state: BackgroundState): boolean {
  return running(state).length > 0 || state.sleep !== null;
}
