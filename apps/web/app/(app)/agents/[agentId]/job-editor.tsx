'use client';

/**
 * "Its job" in a bot's About card: the job in a sentence or two, and for
 * its owner an Edit that turns it into a box. Saving a new job has the
 * bot's instructions written again for it (use-rewrite.ts), so the box
 * says so before the press and the card says so after.
 *
 * What can be saved, what is sent and what a failure leaves on screen are
 * rewrite.model.ts.
 */

import Link from 'next/link';
import { Textarea, buttonClass } from '@renkei/ui';
import type { StoredAgent } from '@/lib/agents/store';
import { canSubmit, errorLine, isBusy, progressLine } from './rewrite.model';
import { useRewrite } from './use-rewrite';

const QUIET_LINK = 'text-xs font-medium text-blue-600 hover:underline dark:text-blue-400';

export default function JobEditor({
  agent,
  watchLines,
  canEdit,
}: {
  agent: StoredAgent;
  watchLines: string[];
  canEdit: boolean;
}): React.ReactNode {
  const { state, dispatch, rewrite, pending } = useRewrite(agent, watchLines);
  const busy = isBusy(state) || pending;
  const progress = progressLine(state);
  const error = errorLine(state);
  const open = state.phase !== 'reading';

  return (
    <div className="border-t border-gray-200 py-3 dark:border-gray-800">
      <div className="flex items-center justify-between gap-2">
        <h3 id="bot-job" className="text-xs font-semibold text-gray-600 dark:text-gray-400">
          Its job
        </h3>
        {canEdit && !open ? (
          <button
            type="button"
            onClick={() => dispatch({ type: 'editStarted', job: agent.description ?? '' })}
            className={QUIET_LINK}
          >
            Edit
          </button>
        ) : null}
      </div>
      <div className="mt-1.5">
        {open ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void rewrite();
            }}
          >
            <Textarea
              aria-labelledby="bot-job"
              rows={4}
              value={state.text}
              disabled={busy}
              placeholder="Read new mail from customers, and draft a reply for me to check."
              onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Say it the way you would to a coworker. Saving writes its instructions again for this
              job.
            </p>
            {progress ? (
              <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-400">
                {progress}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
                {error}
              </p>
            ) : null}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => dispatch({ type: 'cancelled' })}
                className={buttonClass('secondary', 'sm')}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit(state) || pending}
                className={buttonClass('primary', 'sm')}
              >
                Save
              </button>
            </div>
          </form>
        ) : agent.description ? (
          <p className="break-words text-sm text-gray-800 dark:text-gray-200">
            {agent.description}
          </p>
        ) : (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No summary of its job yet. One is written when it is saved.
          </p>
        )}
        {state.done && !open ? (
          <p role="status" className="mt-2 text-xs text-gray-600 dark:text-gray-400">
            Its instructions were written again for this job.{' '}
            <Link href={`/agents/${agent.id}?tab=knows`} className={QUIET_LINK}>
              Read them
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
}
