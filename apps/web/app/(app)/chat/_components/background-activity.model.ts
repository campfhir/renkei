/**
 * The indicator above the message box that says something is going on
 * behind the chat: background sub-agents at work, the chat asleep until a
 * set time, a sub-agent that failed and has not been looked at, or a pull
 * request the chat is watching. A pill of icons and numbers; pressed, it
 * opens a small panel with one row per thing — what each sub-agent is on
 * and how far, when the sleep ends, what is watched and until when — and
 * the things the person can do there: stop a sub-agent, wake the chat
 * now, stop watching a pull request.
 *
 * Pure: the server's answer, the time and the ids a browser remembers as
 * seen all come in as actions or arguments. background-activity.tsx
 * fetches, ticks the clock and renders. Tested in
 * background-activity.model.test.ts.
 */

import type {
  BackgroundAgentView,
  BackgroundSleepView,
  BackgroundWatchView,
  ChatBackgroundView,
} from '@/lib/chat/background-view';
import { toolDoing, type JumpOffer } from './message-list.model';

/** How often the page asks again while there is something to show or a reply is under way. */
export const BACKGROUND_POLL_MS = 4_000;

export interface BackgroundState {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  /** The pull requests the chat is watching. */
  watches: BackgroundWatchView[];
  open: boolean;
  /** Failed sub-agents the person has already looked at, by their call. */
  seen: string[];
  /** The failed ones this opening of the panel is showing, seen or not. */
  viewing: string[];
  /** The press still on its way: a stop of one sub-agent, the wake, or the end of one watch. */
  pending:
    { kind: 'stop'; toolUseId: string } | { kind: 'wake' } | { kind: 'unwatch'; id: string } | null;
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
  | { type: 'unwatchPressed'; id: string }
  | { type: 'unwatched'; id: string }
  | { type: 'actionFailed'; message: string }
  | { type: 'errorDismissed' };

/** The state a page opens on: what the server found behind the chat as it rendered, or nothing. */
export function initBackground(view?: ChatBackgroundView | null): BackgroundState {
  return {
    agents: view?.agents ?? [],
    sleep: view?.sleep ?? null,
    watches: view?.watches ?? [],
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
  return (
    running(state).length > 0 ||
    state.sleep !== null ||
    state.watches.length > 0 ||
    unseenFailed(state).length > 0
  );
}

/** The panel has something in it. */
function hasRows(state: BackgroundState): boolean {
  return panelAgents(state).length > 0 || state.sleep !== null || state.watches.length > 0;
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
      const next = {
        ...state,
        agents: action.view.agents,
        sleep: action.view.sleep,
        watches: action.view.watches,
      };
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
    case 'unwatchPressed':
      if (state.pending || !state.watches.some((watch) => watch.id === action.id)) return state;
      return { ...state, pending: { kind: 'unwatch', id: action.id }, error: null };
    case 'unwatched': {
      const next = {
        ...state,
        pending: null,
        watches: state.watches.filter((watch) => watch.id !== action.id),
      };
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
  /** Everything working now: helper bots and scripts. */
  agents: number;
  /** Helper bots working now. */
  bots: number;
  /** Scripts working through their steps now: drawn apart, with a mark of their own. */
  scripts: number;
  /** Failed and not yet looked at. */
  failed: number;
  /** The sleep's time left, or null when the chat is not asleep. */
  sleepLeft: string | null;
  /** Pull requests being watched. */
  watches: number;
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
  // A script is a program working through steps, and is said so.
  const scripts = running(state).filter((agent) => agent.script).length;
  const bots = agents - scripts;
  const failed = unseenFailed(state).length;
  const sleepLeft = state.sleep ? countdown(state.sleep.deadlineAt, now) : null;
  const watches = state.watches.length;
  const parts = [
    ...(bots > 0 ? [`${bots} background helper bot${bots === 1 ? '' : 's'} working`] : []),
    ...(scripts > 0
      ? [
          scripts === 1
            ? 'working through steps in the background'
            : `${scripts} sets of steps working in the background`,
        ]
      : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(sleepLeft ? [`asleep, ${sleepLeft} left`] : []),
    ...(watches > 0 ? [`watching ${watches} pull request${watches === 1 ? '' : 's'}`] : []),
  ];
  return {
    agents,
    bots,
    scripts,
    failed,
    sleepLeft,
    watches,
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
  const doing = agent.lastTool ? toolDoing(agent.lastTool) : 'Starting';
  if (agent.script) {
    // The step it is on, when the program named its steps; else what it last called.
    const calls = `${agent.toolCalls} tool call${agent.toolCalls === 1 ? '' : 's'}`;
    return `${agent.scriptLine ?? doing} · ${calls}`;
  }
  return `${doing} · step ${agent.steps} of ${agent.maxSteps}`;
}

/** What the row's Stop is called, for a screen reader. */
export function agentStopLabel(agent: BackgroundAgentView): string {
  return `Stop the ${agent.script ? 'steps' : 'helper bot'} on ${agentTitle(agent)}`;
}

/** A watch's heading: the pull request, by its number. */
export function watchTitle(watch: BackgroundWatchView): string {
  return `PR #${watch.prNumber}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long until the watch ends on its own: "6 days", "1 day", "under a day". */
function watchLeft(expiresAt: string, now: number): string {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left < DAY_MS) return 'under a day';
  const days = Math.floor(left / DAY_MS);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * A watch's second line: what is watched and the pull request's branch. A
 * watch on reviews also says when it ends; one on pipelines alone does
 * not. Once the pull request merged and the watch went on to the merge's
 * pipeline, the line names the branch that pipeline runs on instead. What
 * a pipeline or a review came to is not kept here: it arrives as a turn
 * of the chat.
 */
export function watchLine(watch: BackgroundWatchView, now: number): string {
  if (watch.mergedInto) return `merged · pipeline on ${watch.mergedInto}`;
  const what =
    [watch.pipelines ? 'pipeline' : '', watch.reviews ? 'reviews' : '']
      .filter(Boolean)
      .join(' and ') || 'nothing';
  const branch = watch.branch ? ` · ${watch.branch}` : '';
  const ends = watch.reviews ? ` · ends in ${watchLeft(watch.expiresAt, now)}` : '';
  return `${what}${watch.mergeWhenGreen ? ', merges when green' : ''}${branch}${ends}`;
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

export function unwatching(state: BackgroundState, id: string): boolean {
  return state.pending?.kind === 'unwatch' && state.pending.id === id;
}

/**
 * Whether to keep asking the server: only while something is working or
 * asleep. A chat with nothing behind it asks nothing — the page hears of
 * a new sub-agent from the reply's stream, and of a sleep when the reply
 * ends, and asks then. A failure alone is over; nothing more will come.
 * A watch alone does not poll either: it can last days, and what arrives
 * on it wakes the chat, which the thread looks for itself (looksForWake,
 * chat-thread.model.ts).
 */
export function shouldPoll(state: BackgroundState): boolean {
  return running(state).length > 0 || state.sleep !== null;
}
