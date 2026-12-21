'use client';

/**
 * A bot's instructions on "What it knows": each part under its heading.
 * For its owner each part has an Edit that turns it into a box, with
 * Save and Cancel under it; Save stores exactly what was typed. Over the
 * parts, "Change what it does" changes them in words instead
 * (change-what-it-does.tsx).
 *
 * How the instructions come apart and go back together, when a part's
 * Save can be pressed and what a refused save leaves on screen are
 * instructions.model.ts.
 */

import { useReducer } from 'react';
import { Textarea, buttonClass, cardClass } from '@renkei/ui';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import ChangeWhatItDoes from './change-what-it-does';
import { INITIAL, canSave, errorLine, partsOf, reducer, requestBody } from './instructions.model';

const QUIET_LINK = 'text-xs font-medium text-blue-600 hover:underline dark:text-blue-400';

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
  const parts = partsOf(agent.instructions);

  const save = async (index: number) => {
    const body = requestBody(agent, state, index);
    if (!body || !canSave(state, agent.instructions, index)) return;
    dispatch({ type: 'saveStarted', index });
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
      <h2 id="bot-instructions" className="mb-2 text-sm font-semibold">
        Its instructions
      </h2>
      {canEdit ? <ChangeWhatItDoes agent={agent} watchLines={watchLines} className="mb-3" /> : null}

      <div aria-label="Instructions" role="group" className={`${cardClass()} space-y-4`}>
        {parts.map((part, index) => {
          const label = part.heading ?? 'Instructions';
          const typed = state.open[index];
          const saving = state.saving === index;
          const error = errorLine(state, index);
          return (
            <div key={`${label}-${index}`}>
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-semibold">{label}</h3>
                {canEdit && typed === undefined ? (
                  <button
                    type="button"
                    aria-label={`Edit ${label}`}
                    onClick={() => dispatch({ type: 'editStarted', index, body: part.body })}
                    className={QUIET_LINK}
                  >
                    Edit
                  </button>
                ) : null}
              </div>
              {typed === undefined ? (
                part.body ? (
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-gray-300">
                    {part.body}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                    {agent.instructions.trim() ? 'Nothing here yet.' : 'No instructions yet.'}
                  </p>
                )
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(index);
                  }}
                >
                  <Textarea
                    aria-label={label}
                    className="mt-1"
                    rows={Math.min(16, Math.max(3, typed.split('\n').length + 1))}
                    value={typed}
                    disabled={saving}
                    onChange={(event) =>
                      dispatch({ type: 'typed', index, body: event.target.value })
                    }
                  />
                  {error ? (
                    <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
                      {error}
                    </p>
                  ) : null}
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => dispatch({ type: 'cancelled', index })}
                      className={buttonClass('secondary', 'sm')}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!canSave(state, agent.instructions, index) || pending}
                      className={buttonClass('primary', 'sm')}
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
        {canEdit ? (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Changes apply to its next task. Anything it is working on keeps the instructions it
            started with.
          </p>
        ) : null}
      </div>
    </section>
  );
}
