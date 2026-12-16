/**
 * invariant: nothing on a row counts turns or names a tool. "How it did it"
 * leads to the task's page for that.
 *
 * invariant: the tab holds only the bot's latest tasks, which the page reads
 * once, and narrows them in the browser. What is older than what the page
 * read is on the full history.
 */

import type { PendingAsk } from '@/lib/bots/pending-ask';
import { outcomeLine, taskOutcome } from '@/lib/bots/task-story';
import { taskName } from '@/lib/bots/task-words';

export interface TaskSource {
  id: string;
  status: string;
  title: string | null;
  triggerKind: string;
  errorKind: string | null;
  error: string | null;
  createdAt: string;
}

export type TaskGroup = 'waiting' | 'working' | 'done' | 'unfinished';

export interface TaskRow {
  id: string;
  name: string;
  /** invariant: how it reached the bot; set only when the name is the task's own. */
  source: string | null;
  createdAt: string;
  status: string;
  errorKind: string | null;
  group: TaskGroup;
  /** example: "Outcome", or "What happened". */
  outcomeLabel: string;
  /** invariant: null while there is nothing to say. */
  outcome: string | null;
  tone: 'done' | 'failed' | 'quiet';
  /** invariant: null unless it is waiting on a person. */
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
 * invariant: `lastTurns` is each task's last turn as its owner may read it,
 * where a finished task's answer is kept.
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

export const ROWS_AT_A_TIME = 10;

export interface TasksListState {
  filter: TaskFilter;
  query: string;
  /** invariant: a count of the matching rows on screen. */
  shown: number;
}

export type TasksListAction =
  | { type: 'filterPicked'; filter: TaskFilter }
  | { type: 'searched'; query: string }
  | { type: 'moreAsked' };

export const initialTasksList: TasksListState = { filter: 'all', query: '', shown: ROWS_AT_A_TIME };

export function tasksListReducer(state: TasksListState, action: TasksListAction): TasksListState {
  switch (action.type) {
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
 * why: a group with no task in it is left out, unless it is the one picked,
 * so the person can see what they are looking at and leave it.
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

  hasMore: boolean;
  /** invariant: null when some rows show. */
  empty: string | null;
}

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

/** why: the filters and the search are only worth showing once there is a list to narrow. */
export function showsNarrowing(rows: readonly TaskRow[]): boolean {
  return rows.length > ROWS_AT_A_TIME / 2;
}
