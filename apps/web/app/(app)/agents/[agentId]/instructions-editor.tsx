'use client';

/**
 * A bot's instructions on "What it knows": each part under its heading,
 * and for its owner an Edit that turns each part into a box, and "Write
 * them again from its job", which has them written afresh for the job
 * the page shows under its name (use-rewrite.ts).
 *
 * How the instructions come apart and go back together, when Save can be
 * pressed and what a refused save leaves on screen are
 * instructions.model.ts.
 */

import { useReducer } from 'react';
import { Textarea, buttonClass, cardClass } from '@renkei/ui';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  INITIAL,
  canSave,
  errorLine,
  reducer,
  requestBody,
  sectionsOf,
} from './instructions.model';
import {
  MIN_JOB_LENGTH,
  errorLine as rewriteErrorLine,
  isBusy as isRewriting,
  progressLine,
} from './rewrite.model';
import { useRewrite } from './use-rewrite';

export default function InstructionsEditor({
  agent,
  watchLines,
  canEdit,
}: {
  agent: StoredAgent;
  watchLines: string[];
  canEdit: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  const rewriting = useRewrite(agent, watchLines);
  const sections = sectionsOf(agent.instructions);
  const job = agent.description?.trim() ?? '';
  const busy = state.saving || pending || isRewriting(rewriting.state) || rewriting.pending;
  const error = errorLine(state) ?? rewriteErrorLine(rewriting.state);
  const progress = progressLine(rewriting.state);

  const save = async () => {
    const body = requestBody(agent, state);
    if (!body || !canSave(state, agent.instructions)) return;
    dispatch({ type: 'saveStarted' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (result.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(result.data, 'Its instructions could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  };

  return (
    <section aria-labelledby="bot-instructions">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="bot-instructions" className="text-sm font-semibold">
          Its instructions
        </h2>
        {canEdit && !state.editing ? (
          <div className="flex flex-wrap gap-2">
            {job.length >= MIN_JOB_LENGTH ? (
              <button
                type="button"
                disabled={busy}
                title="Has them written afresh for the job shown under its name"
                onClick={() => void rewriting.rewrite(job)}
                className={buttonClass('secondary', 'sm')}
              >
                Write them again from its job
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => dispatch({ type: 'editStarted', instructions: agent.instructions })}
              className={buttonClass('secondary', 'sm')}
            >
              Edit
            </button>
          </div>
        ) : null}
      </div>

      {progress ? (
        <p role="status" className="mb-2 text-xs text-gray-600 dark:text-gray-400">
          {progress}
        </p>
      ) : null}
      {rewriting.state.done ? (
        <p role="status" className="mb-2 text-xs text-gray-600 dark:text-gray-400">
          Written again for its job.
        </p>
      ) : null}

      <div className={cardClass()}>
        {state.editing ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {state.editing.map((section, index) => {
              const label = section.heading ?? 'Instructions';
              return (
                <label key={`${label}-${index}`} className="block">
                  <span className="text-sm font-semibold">{label}</span>
                  <Textarea
                    className="mt-1 font-mono"
                    rows={Math.min(16, Math.max(3, section.body.split('\n').length + 1))}
                    value={section.body}
                    disabled={busy}
                    onChange={(event) =>
                      dispatch({ type: 'typed', index, body: event.target.value })
                    }
                  />
                </label>
              );
            })}
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Changes apply to its next task. Anything it is working on keeps the instructions it
              started with.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => dispatch({ type: 'cancelled' })}
                className={buttonClass('secondary')}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSave(state, agent.instructions) || pending}
                className={buttonClass()}
              >
                {state.saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        ) : sections.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">No instructions yet.</p>
        ) : (
          <div aria-label="Instructions" role="group" className="space-y-4">
            {sections.map((section, index) => (
              <div key={`${section.heading ?? ''}-${index}`}>
                {section.heading ? (
                  <h3 className="text-sm font-semibold">{section.heading}</h3>
                ) : null}
                {section.body ? (
                  <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">
                    {section.body}
                  </p>
                ) : (
                  <p className="mt-1 text-sm italic text-gray-400">(empty)</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
