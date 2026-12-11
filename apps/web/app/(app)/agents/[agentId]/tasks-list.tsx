/**
 * The Tasks tab of a bot's page: its latest tasks, newest first. A row
 * says the task's name, then how it reached the bot and when, with where
 * it stands; a task nothing has named is called by how it reached the bot
 * (taskName, lib/bots/task-words.ts). The whole row opens the task.
 *
 * What the bot looked at and found nothing to do in is not listed. One
 * quiet line over the list counts it and leads to the full history,
 * where it can all be seen. Which rows and which line is
 * bot-page.model.ts (tasksView); the page does the reading.
 */

import React from 'react';
import Link from 'next/link';
import LocalTime from '@/components/local-time';
import { errorSummary } from '@/lib/agents/run-labels';
import { taskName } from '@/lib/bots/task-words';
import type { RunSummary } from '@/lib/agents/runs-view';
import { cardClass } from '@renkei/ui';
import { StatusPill } from '../run-timeline';
import { NO_TASKS, type TasksView } from './bot-page.model';

export default function TasksList({
  agentId,
  view,
}: {
  agentId: string;
  view: TasksView<RunSummary>;
}): React.ReactNode {
  const history = `/agents/${agentId}/runs`;
  return (
    <section aria-label="Tasks" className={cardClass()}>
      {view.line ? (
        <p className="mb-3 rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600 dark:bg-gray-900 dark:text-gray-400">
          {view.line}{' '}
          <Link
            href={history}
            className="font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            Show everything it looked at
          </Link>
        </p>
      ) : null}
      {view.rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{NO_TASKS}</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-800">
          {view.rows.map((run) => {
            const named = taskName(run.title, run.triggerKind);
            return (
              <li key={run.id}>
                <Link
                  href={`${history}/${run.id}`}
                  className="-mx-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-3 hover:bg-gray-50 dark:hover:bg-gray-900"
                >
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block truncate text-sm font-semibold">{named.name}</span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {named.source ? `${named.source} · ` : null}
                      <LocalTime at={run.createdAt} />
                      {run.status === 'failed' && run.errorKind ? (
                        <span className="text-red-600 dark:text-red-400">
                          {' · '}
                          {errorSummary(run.errorKind)}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <StatusPill status={run.status} errorKind={run.errorKind} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {view.more ? (
        <p className="border-t border-gray-200 pt-3 text-sm dark:border-gray-800">
          <Link
            href={history}
            className="font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            Show older tasks
          </Link>
        </p>
      ) : null}
    </section>
  );
}
