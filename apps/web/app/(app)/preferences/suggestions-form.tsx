'use client';

/**
 * Whether chats suggest what to ask next over the message box. One switch,
 * saved as it is pressed; what a press and its answer do is
 * suggestions-form.model.ts.
 */

import { useReducer } from 'react';
import { Switch, cardClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import { logFailedResponse } from '@/lib/client-logger';
import { initSuggestionsForm, requestBody, suggestionsFormReducer } from './suggestions-form.model';

export default function SuggestionsForm({ initial }: { initial: boolean }) {
  const [state, dispatch] = useReducer(suggestionsFormReducer, initial, initSuggestionsForm);

  async function change(on: boolean) {
    if (state.saving) return;
    dispatch({ type: 'switched', on });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(on)),
      });
      if (response.ok) {
        dispatch({ type: 'stored' });
      } else {
        await logFailedResponse('preferences', 'could not save the suggestions switch', response);
        dispatch({ type: 'failed' });
      }
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'failed' });
    }
  }

  return (
    <section aria-labelledby="suggestions-heading" className={cardClass()}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 id="suggestions-heading" className="font-semibold">
            Suggestions
          </h3>
          <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
            Suggest what to ask next in a chat.
          </p>
        </div>
        <Switch
          checked={state.enabled}
          label="Suggest what to ask next"
          onChange={(on) => void change(on)}
        />
      </div>
      {state.failed ? (
        <p className="mt-2 text-sm text-red-600 dark:text-red-400">Could not save.</p>
      ) : null}
    </section>
  );
}
