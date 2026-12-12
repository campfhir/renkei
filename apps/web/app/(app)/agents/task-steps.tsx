/**
 * The steps a bot took on a task, for whoever opens "How it did it"
 * (lib/bots/task-story.ts says what a step is). One line per step: what it
 * did by its plain name, who or what it was about, and whether it changed
 * something or only read. A step that did not go through says so. Details
 * opens the step's arguments laid out as an approval card lays them out
 * (components/proposed-call.tsx) and what came back.
 *
 * No hooks: the task's page (a client component, kept current by its
 * stream) and a server page can both draw it.
 */

import React from 'react';
import ProposedCall from '@/components/proposed-call';
import { stepNote, type TaskSteps } from '@/lib/bots/task-story';
import { badgeClass } from '@renkei/ui';
import { clampOf } from './run-timeline.model';

export default function TaskStepList({ story }: { story: TaskSteps }): React.ReactNode {
  return (
    <ol aria-label="Steps" className="divide-y divide-gray-100 dark:divide-gray-900">
      {story.steps.map((step) => {
        const note = stepNote(step.state);
        const hasDetails = step.call !== null || step.raw !== null || step.result !== null;
        const clamp = step.result ? clampOf(step.result) : null;
        return (
          <li key={step.ordinal} className="flex gap-3 py-3" data-task-step={step.state}>
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-medium tabular-nums text-gray-600 dark:bg-gray-800 dark:text-gray-300"
            >
              {step.ordinal}
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={`font-medium ${
                    step.state === 'failed'
                      ? 'text-red-700 dark:text-red-400'
                      : step.state === 'not-made'
                        ? 'text-gray-500 line-through'
                        : 'text-gray-900 dark:text-gray-100'
                  }`}
                >
                  {step.what}
                </span>
                {step.change && step.state === 'done' ? (
                  <span className={badgeClass('amber', 'soft', 'sm')}>changed something</span>
                ) : null}
                {note ? (
                  <span
                    className={`text-xs ${step.state === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-gray-500'}`}
                  >
                    {note}
                  </span>
                ) : null}
              </p>
              {step.about ? (
                <p className="break-words text-gray-600 dark:text-gray-400">{step.about}</p>
              ) : null}
              {hasDetails ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">
                    Details
                  </summary>
                  <div className="mt-1 rounded-md border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-900">
                    {step.call ? <ProposedCall call={step.call} /> : null}
                    {step.raw ? (
                      <p className="break-all font-mono text-xs text-gray-600 dark:text-gray-400">
                        {step.raw}
                      </p>
                    ) : null}
                    {step.result ? (
                      <div className="mt-2 border-t border-gray-200 pt-2 text-xs text-gray-600 dark:border-gray-800 dark:text-gray-400">
                        <p className="font-medium text-gray-700 dark:text-gray-300">
                          What came back
                        </p>
                        {clamp ? (
                          <details>
                            <summary className="cursor-pointer list-none">
                              <span className="break-all">{clamp.preview}</span>{' '}
                              <span className="whitespace-nowrap text-blue-600 dark:text-blue-400">
                                {clamp.showAll}
                              </span>
                            </summary>
                            <p className="mt-1 whitespace-pre-wrap break-all">{step.result}</p>
                          </details>
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{step.result}</p>
                        )}
                      </div>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </div>
          </li>
        );
      })}
      {story.hidden > 0 ? (
        <li className="py-3 text-xs text-gray-500 dark:text-gray-400">
          {story.hidden} more {story.hidden === 1 ? 'step is' : 'steps are'} not shown to you.
        </li>
      ) : null}
    </ol>
  );
}
