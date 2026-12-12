/**
 * The Tasks tab of a bot's page, with no React: what a row says, which
 * rows show, and what the filters and the search box do.
 *
 * A row is a task the way a person asks about it: its name, how it reached
 * the bot and when, and what came of it in a line (lib/bots/task-story.ts).
 * A task waiting on a person carries what it asks, to be decided on the
 * row. Nothing on a row counts turns or names a tool; "How it did it"
 * leads to the task's page for that.
 *
 * The tab holds the bot's latest tasks (the page reads them once) and
 * narrows them in the browser: by where they stand, and by words in the
 * name or the outcome. It shows a handful and gives more when asked. What
 * is older than what the page read is on the full history, one link away.
 *
 * tasks-list.tsx renders from this. Tested in tasks-list.model.test.ts.
 */

import type { PendingAsk } from '@/lib/bots/pending-ask';
import { outcomeLine, taskOutcome } from '@/lib/bots/task-story';
import { taskName } from '@/lib/bots/task-words';

/** A task as the page read it, before it is put into words. */
export interface TaskSource {
  id: string;
  status: string;
  title: string | null;
  triggerKind: string;
  errorKind: string | null;
  error: string | null;
  createdAt: string;
}

/** Where a task stands, as the filters group it. */
export type TaskGroup = 'waiting' | 'working' | 'done' | 'unfinished';

export interface TaskRow {
  id: string;
  name: string;
  /** How it reached the bot, when the name is the task's own. */
  source: string | null;
  createdAt: string;
  status: string;
  errorKind: string | null;
  group: TaskGroup;
  /** The small word before the outcome: "Outcome", or "What happened". */
  outcomeLabel: string;
  /** What came of it, in a line; null while there is nothing to say. */
  outcome: string | null;
  tone: 'done' | 'failed' | 'quiet';
  /** What it is waiting on a person for, when it is. */
  pending: PendingAsk | null;
}

export function groupOf(status: string): TaskGroup {
  switch (status) {
    case 'waiting':
      return 'waiting';
    case 'queued':
    case 'running':
      return 'working';
    case 'failed':
    case 'canceled':
      return 'unfinished';
    default:
      return 'done';
  }
}

/**
 * The rows, in the order the tasks came. `lastTurns` is each task's last
 * turn as its owner may read it, where a finished task's answer is kept;
 * `pending` is what each waiting task asks.
 */
export function taskRows(
  tasks: readonly TaskSource[],
  lastTurns: ReadonlyMap<string, unknown>,
  pending: ReadonlyMap<string, PendingAsk>
): TaskRow[] {
  return tasks.map((task) => {
    const named = taskName(task.title, task.triggerKind);
    const turn = lastTurns.get(task.id);
    const outcome = taskOutcome({
      status: task.status,
      errorKind: task.errorKind,
      error: task.error,
      attempts: turn === undefined ? [] : [{ detail: turn }],
    });
    return {
      id: task.id,
      name: named.name,
      source: named.source,
      createdAt: task.createdAt,
      status: task.status,
      errorKind: task.errorKind,
      group: groupOf(task.status),
      outcomeLabel: outcome.heading,
      outcome: outcomeLine(outcome.text),
      tone: outcome.tone,
      pending: pending.get(task.id) ?? null,
    };
  });
}

export type TaskFilter = 'all' | TaskGroup;

/** How many rows the tab shows before it is asked for more. */
export const ROWS_AT_A_TIME = 10;

export interface TasksListState {
  filter: TaskFilter;
  query: string;
  /** How many of the matching rows are on screen. */
  shown: number;
}

export type TasksListAction =
  | { type: 'filterPicked'; filter: TaskFilter }
  | { type: 'searched'; query: string }
  | { type: 'moreAsked' };

export const initialTasksList: TasksListState = { filter: 'all', query: '', shown: ROWS_AT_A_TIME };

export function tasksListReducer(state: TasksListState, action: TasksListAction): TasksListState {
  switch (action.type) {
    // A new filter or a new search starts again from the top.
    case 'filterPicked':
      return { ...state, filter: action.filter, shown: ROWS_AT_A_TIME };
    case 'searched':
      return { ...state, query: action.query, shown: ROWS_AT_A_TIME };
    case 'moreAsked':
      return { ...state, shown: state.shown + ROWS_AT_A_TIME };
  }
}

const FILTER_LABELS: Record<TaskFilter, string> = {
  all: 'All',
  waiting: 'Waiting for you',
  working: 'Working',
  done: 'Done',
  unfinished: 'Didn’t finish',
};

export interface FilterChip {
  filter: TaskFilter;
  label: string;
  count: number;
  picked: boolean;
}

/**
 * The filters over the list, each with how many tasks it holds. All is
 * always offered; a group with no task in it is left out, unless it is
 * the one picked (so the person can see what they are looking at, and
 * leave it).
 */
export function filterChips(rows: readonly TaskRow[], picked: TaskFilter): FilterChip[] {
  const order: TaskFilter[] = ['all', 'waiting', 'working', 'done', 'unfinished'];
  return order
    .map((filter) => ({
      filter,
      label: FILTER_LABELS[filter],
      count: filter === 'all' ? rows.length : rows.filter((row) => row.group === filter).length,
      picked: filter === picked,
    }))
    .filter((chip) => chip.filter === 'all' || chip.count > 0 || chip.picked);
}

function matches(row: TaskRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [row.name, row.source, row.outcome, row.pending ? pendingWords(row.pending) : null].some(
    (text) => text !== null && text.toLowerCase().includes(needle)
  );
}

function pendingWords(pending: PendingAsk): string {
  return pending.kind === 'approval' ? pending.headline : pending.message;
}

export interface VisibleTasks {
  rows: TaskRow[];
  /** More rows match than are on screen. */
  hasMore: boolean;
  /** What to say when no row shows; null when some do. */
  empty: string | null;
}

/** What the tab says when the bot has done no task yet. */
export const NO_TASKS = 'No tasks yet. Message it, or give it something to watch.';
export const NO_MATCH = 'No task matches.';

export function visibleTasks(rows: readonly TaskRow[], state: TasksListState): VisibleTasks {
  const matching = rows.filter(
    (row) => (state.filter === 'all' || row.group === state.filter) && matches(row, state.query)
  );
  return {
    rows: matching.slice(0, state.shown),
    hasMore: matching.length > state.shown,
    empty: matching.length > 0 ? null : rows.length === 0 ? NO_TASKS : NO_MATCH,
  };
}

/** Whether the filters and the search are worth showing: only once there is a list to narrow. */
export function showsNarrowing(rows: readonly TaskRow[]): boolean {
  return rows.length > ROWS_AT_A_TIME / 2;
}
