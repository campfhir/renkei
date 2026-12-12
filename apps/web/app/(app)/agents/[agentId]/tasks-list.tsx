'use client';

/**
 * The Tasks tab of a bot's page (tasks-list.model.ts): its latest tasks,
 * newest first. A row says the task's name, how it reached the bot and
 * when, where it stands, and what came of it in a line. A task waiting on
 * a person shows what it asks as a card to decide on the row
 * (components/pending-ask.tsx). "How it did it" opens the task's page.
 *
 * Over the list, once it is long enough to want narrowing: a filter for
 * each place a task can stand, and a search over names and outcomes. Both
 * work on what the page read; older work is on the full history, linked
 * under the list.
 *
 * What the bot looked at and found nothing to do in is not listed. One
 * quiet line over the list counts it and leads to the full history, where
 * it can all be seen.
 */

import React, { useReducer } from 'react';
import Link from 'next/link';
import LocalTime from '@/components/local-time';
import PendingAskCard from '@/components/pending-ask';
import { chipClass, cardClass, fieldClass } from '@renkei/ui';
import { StatusPill } from '../run-timeline';
import {
  filterChips,
  initialTasksList,
  showsNarrowing,
  tasksListReducer,
  visibleTasks,
  type TaskRow,
} from './tasks-list.model';

const OUTCOME_TONE: Record<TaskRow['tone'], string> = {
  done: 'text-gray-800 dark:text-gray-200',
  failed: 'text-red-700 dark:text-red-400',
  quiet: 'text-gray-600 dark:text-gray-400',
};

/** The filter in force, over the chip's own look. */
const PICKED_CLASS =
  'border-blue-600 bg-blue-50 font-medium text-blue-700 dark:border-blue-500 dark:bg-blue-950/40 dark:text-blue-300';

const LINK_CLASS = 'font-medium text-blue-600 hover:underline dark:text-blue-400';

export default function TasksList({
  agentId,
  rows,
  line,
  older,
}: {
  agentId: string;
  rows: TaskRow[];
  /** How much it looked at against how much became a task; null when all of it did. */
  line: string | null;
  /** There may be older work than the page read. */
  older: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(tasksListReducer, initialTasksList);
  const history = `/agents/${agentId}/runs`;
  const view = visibleTasks(rows, state);

  return (
    <section aria-label="Tasks" className={cardClass()}>
      {line ? (
        <p className="mb-3 rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-900 dark:text-gray-400">
          {line}{' '}
          <Link href={history} className={LINK_CLASS}>
            Show everything it looked at
          </Link>
        </p>
      ) : null}

      {showsNarrowing(rows) ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Show" className="flex flex-1 flex-wrap gap-1.5">
            {filterChips(rows, state.filter).map((chip) => (
              <button
                key={chip.filter}
                type="button"
                aria-pressed={chip.picked}
                onClick={() => dispatch({ type: 'filterPicked', filter: chip.filter })}
                className={`${chipClass()} ${chip.picked ? PICKED_CLASS : ''}`}
              >
                {chip.label} {chip.count}
              </button>
            ))}
          </div>
          <input
            type="search"
            value={state.query}
            onChange={(event) => dispatch({ type: 'searched', query: event.target.value })}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className={`${fieldClass('sm')} sm:max-w-56`}
          />
        </div>
      ) : null}

      {view.empty ? (
        <p className="py-2 text-sm text-gray-500 dark:text-gray-400">{view.empty}</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {view.rows.map((row) => {
            const href = `${history}/${row.id}`;
            return (
              <li key={row.id} data-task-row={row.group} className="space-y-1.5 py-3.5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <Link
                    href={href}
                    className="min-w-0 flex-1 basis-48 break-words text-sm font-semibold text-gray-900 hover:underline dark:text-gray-100"
                  >
                    {row.name}
                  </Link>
                  <StatusPill status={row.status} errorKind={row.errorKind} />
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {row.source ? `${row.source} · ` : null}
                  <LocalTime at={row.createdAt} />
                </p>
                {row.pending ? (
                  <PendingAskCard key={row.pending.cardId ?? 'waiting'} ask={row.pending} />
                ) : row.outcome ? (
                  <p className="flex flex-col gap-x-3 gap-y-0.5 text-sm sm:flex-row">
                    <span className="shrink-0 pt-0.5 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 sm:w-28">
                      {row.outcomeLabel}
                    </span>
                    <span className={`min-w-0 break-words ${OUTCOME_TONE[row.tone]}`}>
                      {row.outcome}
                    </span>
                  </p>
                ) : null}
                <p className={`text-xs ${row.pending || !row.outcome ? '' : 'sm:pl-[7.75rem]'}`}>
                  <Link href={href} className={LINK_CLASS}>
                    How it did it
                  </Link>
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {view.hasMore || older ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-gray-200 pt-3 text-sm dark:border-gray-800">
          {view.hasMore ? (
            <button
              type="button"
              onClick={() => dispatch({ type: 'moreAsked' })}
              className={LINK_CLASS}
            >
              Show more tasks
            </button>
          ) : null}
          {older ? (
            <Link href={history} className={LINK_CLASS}>
              Everything it has looked at
            </Link>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
