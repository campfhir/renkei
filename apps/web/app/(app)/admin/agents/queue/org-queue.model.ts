/**
 * why: clearing is a halt (lib/agents/force-halt.ts): the run goes straight
 * to canceled and its queue jobs are gone, whatever state it is in. It is the
 * operator override, not a cancel that waits for a worker to reach the run.
 */

import { isStuckRun } from '@/lib/agents/stuck';

export interface OrgQueueRun {
  id: string;
  agentId: string;
  agentName: string;
  ownerSubject: string;
  ownerEmail: string | null;
  status: string;
  /** invariant: null when nothing has named the task. */
  title: string | null;
  triggerKind: string;
  createdAt: string;
  startedAt: string | null;
  resumedAt: string | null;
  cancelRequestedAt: string | null;
}

export interface OrgQueueRow {
  id: string;
  agentId: string;
  agentName: string;
  /** invariant: the owner's email, or their subject when there is none. */
  owner: string;
  status: string;
  triggerKind: string;
  /**
   * example: "Chase the invoice · via schedule", or only "via schedule" when
   * the task has no name.
   */
  taskLine: string;
  createdAt: string;
  /** example: "3 h in queue", "running 12 min", "waiting 2 d". */
  age: string;
  /** invariant: queued or running past the stuck horizon (lib/agents/stuck.ts). */
  stuck: boolean;
  /** invariant: a cancel was asked for and has not landed. */
  cancelAsked: boolean;
}

/** invariant: in tab order. */
export const LIVE_TABS = ['queued', 'running', 'waiting'] as const;
export type LiveTab = (typeof LIVE_TABS)[number];

export function isLiveTab(value: unknown): value is LiveTab {
  return LIVE_TABS.some((tab) => tab === value);
}

/** example: "45 s", "12 min", "3 h", "4 d". */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function ageOf(run: OrgQueueRun, nowMs: number): string {
  const since = (iso: string | null) => nowMs - Date.parse(iso ?? run.createdAt);
  if (run.status === 'queued') return `${span(since(run.resumedAt))} in queue`;
  if (run.status === 'running') return `working ${span(since(run.startedAt))}`;
  return `waiting ${span(since(run.createdAt))}`;
}

/** invariant: rows keep the order given, which is oldest first. */
export function queueRows(runs: readonly OrgQueueRun[], nowMs: number): OrgQueueRow[] {
  return runs.map((run) => ({
    id: run.id,
    agentId: run.agentId,
    agentName: run.agentName,
    owner: run.ownerEmail ?? run.ownerSubject,
    status: run.status,
    triggerKind: run.triggerKind,
    taskLine: [run.title?.trim() || null, `via ${run.triggerKind}`]
      .filter((part) => part !== null)
      .join(' · '),
    createdAt: run.createdAt,
    age: ageOf(run, nowMs),
    stuck: isStuckRun(run, nowMs),
    cancelAsked: run.cancelRequestedAt !== null,
  }));
}

function sentenceCase(words: string): string {
  return `${words[0].toUpperCase()}${words.slice(1)}`;
}

/**
 * why: a tab is named in the words the rest of the app uses for a bot's work:
 * a queued run is up next and a running one is working. Waiting stays plain
 * here: the operator is not the one it waits for.
 */
export function liveTabWords(tab: string): string {
  switch (tab) {
    case 'queued':
      return 'up next';
    case 'running':
      return 'working';
    default:
      return tab;
  }
}

/** example: "All 12", "Up next 9". */
export function tabLabels(
  counts: readonly { status: string; count: number }[]
): { value: LiveTab | undefined; label: string }[] {
  const of = (status: string) => counts.find((c) => c.status === status)?.count ?? 0;
  const total = LIVE_TABS.reduce((sum, tab) => sum + of(tab), 0);
  return [
    { value: undefined, label: `All ${total}` },
    ...LIVE_TABS.map((tab) => ({
      value: tab,
      label: `${sentenceCase(liveTabWords(tab))} ${of(tab)}`,
    })),
  ];
}

export interface OrgQueueState {
  /**
   * invariant: true after Select: a press on a row picks it. Otherwise a
   * press on a row opens the run.
   */
  selecting: boolean;
  selected: string[];
  halting: string[];
  /** invariant: halted since the page loaded; shown as Halted until it reloads. */
  halted: string[];
  error: string | null;
  /**
   * invariant: every run the tab matches is picked, not just this page's.
   * "Halt all" then halts them on the server in batches.
   */
  allMatching: boolean;
  /** invariant: set only while halting every matching run. */
  progress: { halted: number; total: number } | null;
  /** invariant: set when halting every matching run finished: what it did. */
  done: string | null;
}

export type OrgQueueAction =
  | { type: 'startSelecting' }
  | { type: 'stopSelecting' }
  /** invariant: `pageIds` are this page's runs. */
  | { type: 'toggle'; runId: string; pageIds: readonly string[] }
  | { type: 'toggleAll'; runIds: readonly string[] }
  | { type: 'haltStarted'; runIds: readonly string[] }
  | {
      type: 'haltAnswered';
      halted: readonly string[];
      refused: readonly { runId: string; error: string }[];
    }
  | { type: 'haltFailed'; runIds: readonly string[]; error: string }
  | { type: 'pickAllMatching' }
  | { type: 'clearAllMatching' }
  | { type: 'allHaltStarted'; total: number }
  /** invariant: `remaining` is how many runs still match after the batch. */
  | { type: 'allHaltBatch'; halted: number; remaining: number }
  | { type: 'allHaltFailed'; error: string };

export function initOrgQueue(): OrgQueueState {
  return {
    selecting: false,
    selected: [],
    halting: [],
    halted: [],
    error: null,
    allMatching: false,
    progress: null,
    done: null,
  };
}

const without = (list: readonly string[], drop: readonly string[]) =>
  list.filter((id) => !drop.includes(id));

export function orgQueueReducer(state: OrgQueueState, action: OrgQueueAction): OrgQueueState {
  switch (action.type) {
    case 'startSelecting':
      return { ...state, selecting: true, done: null };
    case 'stopSelecting':
      return { ...state, selecting: false, selected: [], allMatching: false };
    case 'toggle': {
      if (state.halted.includes(action.runId)) return state;
      // invariant: unpicking one run out of "all" leaves the rest of this
      // page picked.
      if (state.allMatching) {
        return {
          ...state,
          allMatching: false,
          selected: action.pageIds.filter(
            (id) => id !== action.runId && !state.halted.includes(id)
          ),
        };
      }
      return {
        ...state,
        selected: state.selected.includes(action.runId)
          ? without(state.selected, [action.runId])
          : [...state.selected, action.runId],
      };
    }
    case 'toggleAll': {
      if (state.allMatching) return { ...state, allMatching: false, selected: [] };
      const open = action.runIds.filter((id) => !state.halted.includes(id));
      const allPicked = open.length > 0 && open.every((id) => state.selected.includes(id));
      return {
        ...state,
        selected: allPicked
          ? without(state.selected, open)
          : [...state.selected, ...open.filter((id) => !state.selected.includes(id))],
        // invariant: unticking the page's box lets go of every page too.
        allMatching: allPicked ? false : state.allMatching,
      };
    }
    case 'pickAllMatching':
      return { ...state, selecting: true, allMatching: true, done: null };
    case 'clearAllMatching':
      return { ...state, allMatching: false, selected: [] };
    case 'allHaltStarted':
      return { ...state, progress: { halted: 0, total: action.total }, error: null, done: null };
    case 'allHaltBatch': {
      if (!state.progress) return state;
      const halted = state.progress.halted + action.halted;
      // why: finished when nothing is left, or when a batch halted nothing:
      // what is left could not be halted and would only go round again.
      const finished = action.remaining === 0 || action.halted === 0;
      if (!finished) return { ...state, progress: { ...state.progress, halted } };
      return {
        ...state,
        progress: null,
        selecting: false,
        allMatching: false,
        selected: [],
        done:
          action.remaining === 0
            ? `Halted ${halted} ${halted === 1 ? 'task' : 'tasks'}.`
            : `Halted ${halted}; ${action.remaining} could not be halted.`,
      };
    }
    case 'allHaltFailed': {
      const halted = state.progress?.halted ?? 0;
      return {
        ...state,
        progress: null,
        error:
          halted > 0 ? `${action.error} (${halted} were halted before it stopped.)` : action.error,
      };
    }
    case 'haltStarted':
      return {
        ...state,
        halting: [...state.halting, ...action.runIds],
        error: null,
      };
    case 'haltAnswered': {
      const done = [...action.halted, ...action.refused.map((r) => r.runId)];
      return {
        ...state,
        selected: without(state.selected, action.halted),
        halting: without(state.halting, done),
        halted: [...state.halted, ...action.halted.filter((id) => !state.halted.includes(id))],
        error:
          action.refused.length === 0
            ? null
            : action.refused.length === 1
              ? `Task ${action.refused[0].runId.slice(0, 8)} was not halted: ${action.refused[0].error}`
              : `${action.refused.length} tasks were not halted (they had already finished, or are gone).`,
      };
    }
    case 'haltFailed':
      return {
        ...state,
        halting: without(state.halting, action.runIds),
        error: action.error,
      };
  }
}

export function selectAllState(
  state: OrgQueueState,
  runIds: readonly string[]
): 'all' | 'some' | 'none' {
  const open = runIds.filter((id) => !state.halted.includes(id));
  if (state.allMatching && open.length > 0) return 'all';
  const picked = open.filter((id) => state.selected.includes(id)).length;
  if (picked === 0) return 'none';
  return picked === open.length ? 'all' : 'some';
}

export function haltRequest(
  state: OrgQueueState,
  rows: readonly OrgQueueRow[]
): { runs: { agentId: string; runId: string }[] } {
  return {
    runs: rows
      .filter(
        (row) =>
          state.selected.includes(row.id) &&
          !state.halted.includes(row.id) &&
          !state.halting.includes(row.id)
      )
      .map((row) => ({ agentId: row.agentId, runId: row.id })),
  };
}

export function isPicked(state: OrgQueueState, runId: string): boolean {
  if (state.halted.includes(runId)) return false;
  return state.allMatching || state.selected.includes(runId);
}

/**
 * example: "Select all 1,078", or "Unselect all" once taken.
 *
 * invariant: null while a halt of every matching run is running.
 */
export function selectAllLabel(state: OrgQueueState, total: number): string | null {
  if (state.progress) return null;
  return state.allMatching ? 'Unselect all' : `Select all ${total.toLocaleString('en-US')}`;
}

/**
 * example: "Halt 3 selected", "Halt all 1,078", "Halting… 200 of 1,078".
 *
 * invariant: null when none are picked. `total` is how many runs the tab
 * matches.
 */
export function haltSelectedLabel(
  state: OrgQueueState,
  rows: readonly OrgQueueRow[],
  total = 0
): string | null {
  if (state.progress) {
    return `Halting… ${state.progress.halted.toLocaleString('en-US')} of ${state.progress.total.toLocaleString('en-US')}`;
  }
  if (state.allMatching) return `Halt all ${total.toLocaleString('en-US')}`;
  const count = haltRequest(state, rows).runs.length;
  if (state.halting.length > 0 && count === 0) return 'Halting…';
  return count > 0 ? `Halt ${count} selected` : null;
}
