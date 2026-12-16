import type {
  BackgroundAgentView,
  BackgroundSleepView,
  BackgroundWatchView,
  ChatBackgroundView,
} from '@/lib/chat/background-view';
import { toolDoing, type JumpOffer } from './message-list.model';

export const BACKGROUND_POLL_MS = 4_000;

export interface BackgroundState {
  agents: BackgroundAgentView[];
  sleep: BackgroundSleepView | null;
  watches: BackgroundWatchView[];
  open: boolean;
  /** invariant: the tool-use ids of the failed sub-agents the person has already looked at. */
  seen: string[];
  /** invariant: the failed ones this opening of the panel is showing, seen or not. */
  viewing: string[];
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

export function unseenFailed(state: BackgroundState): BackgroundAgentView[] {
  return state.agents.filter(
    (agent) => agent.status === 'failed' && !state.seen.includes(agent.toolUseId)
  );
}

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

export function hasActivity(state: BackgroundState): boolean {
  return (
    running(state).length > 0 ||
    state.sleep !== null ||
    state.watches.length > 0 ||
    unseenFailed(state).length > 0
  );
}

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
      // why: everything it showed has ended, so the panel goes with it.
      return next.open && !hasRows(next) ? close(next) : next;
    }
    case 'seenRestored':
      return { ...state, seen: [...new Set([...state.seen, ...action.seen])] };
    case 'toggled': {
      if (state.open) return close(state);
      if (!hasRows(state)) return state;
      // why: opening is looking, so the failures shown now stop counting on the pill.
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

/** example: "3:42" under an hour, "1h 05m" from there, "0:00" once the deadline has come. */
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
  agents: number;
  failed: number;
  sleepLeft: string | null;
  watches: number;
  label: string;
  /**
   * why: the pill sits where the thread's own "Jump to latest" would, so
   * while it is drawn it carries that press for a reader who has scrolled
   * up.
   */
  jump: JumpOffer;
}

export function pillView(
  state: BackgroundState,
  now: number,
  jump: JumpOffer = 'none'
): PillView | null {
  if (!hasActivity(state) && !state.open) return null;
  const agents = running(state).length;
  const failed = unseenFailed(state).length;
  const sleepLeft = state.sleep ? countdown(state.sleep.deadlineAt, now) : null;
  const watches = state.watches.length;
  const parts = [
    ...(agents > 0 ? [`${agents} background helper bot${agents === 1 ? '' : 's'} working`] : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(sleepLeft ? [`asleep, ${sleepLeft} left`] : []),
    ...(watches > 0 ? [`watching ${watches} pull request${watches === 1 ? '' : 's'}`] : []),
  ];
  return {
    agents,
    failed,
    sleepLeft,
    watches,
    label: `${parts.length > 0 ? parts.join(', ') : 'Background activity'}. ${
      state.open ? 'Hide details' : 'Show details'
    }`,
    jump,
  };
}

export function agentTitle(agent: BackgroundAgentView): string {
  return agent.taskNumber === null ? agent.title : `#${agent.taskNumber} ${agent.title}`;
}

export function agentLine(agent: BackgroundAgentView): string {
  if (agent.status === 'failed') return agent.error ? `Failed: ${agent.error}` : 'Failed';
  return `${agent.lastTool ? toolDoing(agent.lastTool) : 'Starting'} · step ${agent.steps} of ${agent.maxSteps}`;
}

export function watchTitle(watch: BackgroundWatchView): string {
  return `PR #${watch.prNumber}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** example: "6 days", "1 day", "under a day". */
function watchLeft(expiresAt: string, now: number): string {
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left) || left < DAY_MS) return 'under a day';
  const days = Math.floor(left / DAY_MS);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * invariant: what a pipeline or a review came to is not kept here. It
 * arrives as a turn of the chat.
 */
export function watchLine(watch: BackgroundWatchView, now: number): string {
  const what =
    [watch.pipelines ? 'pipeline' : '', watch.reviews ? 'reviews' : '']
      .filter(Boolean)
      .join(' and ') || 'nothing';
  const branch = watch.branch ? ` · ${watch.branch}` : '';
  const ends = watch.reviews ? ` · ends in ${watchLeft(watch.expiresAt, now)}` : '';
  return `${what}${watch.mergeWhenGreen ? ', merges when green' : ''}${branch}${ends}`;
}

/** invariant: one press at a time. */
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
 * why: a chat with nothing behind it asks nothing. The page hears of a
 * new sub-agent from the reply's stream, and of a sleep when the reply
 * ends, and asks then. A failure alone is over; nothing more will come.
 * A watch alone does not poll either: it can last days, and what arrives
 * on it wakes the chat, which the thread looks for itself (looksForWake,
 * chat-thread.model.ts).
 */
export function shouldPoll(state: BackgroundState): boolean {
  return running(state).length > 0 || state.sleep !== null;
}
