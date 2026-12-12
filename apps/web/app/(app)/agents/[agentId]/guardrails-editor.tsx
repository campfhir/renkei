'use client';

/**
 * "Guardrails" under a bot's limits: its standing rules, read as written
 * and, for its owner, changed in place. What can be saved and what is
 * sent are guardrails.model.ts.
 */

import { useReducer } from 'react';
import { Textarea, buttonClass } from '@renkei/ui';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import { INITIAL, canSave, errorLine, reducer, requestBody } from './guardrails.model';

const QUIET_LINK = 'text-xs font-medium text-blue-600 hover:underline dark:text-blue-400';

export default function GuardrailsEditor({
  agent,
  canEdit,
}: {
  agent: StoredAgent;
  canEdit: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();
  const busy = state.saving || pending;
  const error = errorLine(state);

  const save = async () => {
    const body = requestBody(agent, state);
    if (!body || !canSave(state, agent.guardrails)) return;
    dispatch({ type: 'saveStarted' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (result.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(result.data, 'Its guardrails could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  };

  // Someone who cannot change them is shown them only when there are some.
  if (!canEdit && !agent.guardrails) return null;

  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 id="bot-guardrails" className="text-xs font-semibold text-gray-600 dark:text-gray-400">
          Guardrails
        </h3>
        {canEdit && state.typed === null ? (
          <button
            type="button"
            onClick={() => dispatch({ type: 'editStarted', guardrails: agent.guardrails })}
            className={QUIET_LINK}
          >
            {agent.guardrails ? 'Edit' : 'Add'}
          </button>
        ) : null}
      </div>
      {state.typed !== null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Textarea
            aria-labelledby="bot-guardrails"
            className="font-mono"
            rows={6}
            value={state.typed}
            disabled={busy}
            placeholder={
              'e.g.\n- Draft only: never send anything to a customer.\n- Never make up numbers; write "(not set)" instead.'
            }
            onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Rules it always follows. They win where they and its instructions disagree, and go in
            full with every model call, so a longer list costs more each time.
          </p>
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
              disabled={!canSave(state, agent.guardrails) || pending}
              className={buttonClass('primary', 'sm')}
            >
              {state.saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      ) : agent.guardrails ? (
        <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-gray-50 p-3 font-mono text-xs leading-relaxed text-gray-800 dark:bg-gray-900 dark:text-gray-200">
          {agent.guardrails}
        </pre>
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          None. It follows its instructions and nothing more.
        </p>
      )}
    </div>
  );
}
