'use client';

/**
 * "Review the revised instructions" under an Improve report whose fixes
 * have been drafted: opens the draft in a dialog, part by part, with "Use
 * them" and "Not now". Using them saves the bot with the new instructions
 * and marks the draft as taken. What is read, sent and left on screen is
 * revised.model.ts.
 */

import { useReducer } from 'react';
import { Notice, buttonClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import { sectionsOf } from './instructions.model';
import { INITIAL, reducer, requestBody } from './revised.model';

export default function RevisedInstructions({
  agent,
  draftId,
}: {
  agent: StoredAgent;
  draftId: string;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const { refresh, pending } = useRefresh();

  const open = async () => {
    dispatch({ type: 'opened' });
    const answer = await getJson<unknown>(`/api/agents/draft/${draftId}`);
    dispatch({ type: 'arrived', answer: answer.data });
  };

  const use = async () => {
    const body = requestBody(agent, state);
    if (!body) return;
    dispatch({ type: 'saveStarted' });
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', body);
    if (result.error) {
      dispatch({
        type: 'saveFailed',
        message: saveRefusal(result.data, 'The revised instructions could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    void fetch(`/api/agents/draft/${draftId}/consume`, { method: 'POST' });
    refresh();
  };

  if (state.used) {
    return (
      <p role="status" className="text-gray-800 dark:text-gray-200">
        The bot now works from the revised instructions.
      </p>
    );
  }

  const saving = state.phase === 'saving';
  return (
    <>
      <p className="text-gray-800 dark:text-gray-200">
        The revised instructions are ready. Read them, then use them or leave the bot as it is.
      </p>
      <button
        type="button"
        disabled={state.phase !== 'closed'}
        onClick={() => void open()}
        className={`${buttonClass()} mt-1.5`}
      >
        Review the revised instructions
      </button>
      {state.phase === 'closed' && state.error ? (
        <p role="alert" className="mt-1.5 text-red-700 dark:text-red-300">
          {state.error}
        </p>
      ) : null}

      {state.instructions !== null && state.phase !== 'closed' ? (
        <Modal
          title="The revised instructions"
          subtitle="Nothing changes until you use them."
          size="lg"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className="max-h-[60vh] space-y-4 overflow-y-auto">
            {sectionsOf(state.instructions).map((section, index) => (
              <div key={`${section.heading ?? ''}-${index}`}>
                {section.heading ? (
                  <h3 className="text-sm font-semibold">{section.heading}</h3>
                ) : null}
                <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">
                  {section.body}
                </p>
              </div>
            ))}
          </div>
          {state.error ? (
            <Notice tone="error" className="mt-3">
              {state.error}
            </Notice>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => dispatch({ type: 'closed' })}
              className={buttonClass('secondary')}
            >
              Not now
            </button>
            <button
              type="button"
              disabled={saving || pending}
              onClick={() => void use()}
              className={buttonClass()}
            >
              {saving ? 'Saving…' : 'Use them'}
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
