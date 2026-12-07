'use client';

/**
 * What a code chat does, unasked, about the pull requests it opens: watch
 * the pipeline (on unless switched off here), and fix a failing one (off
 * unless switched on here). What a person tells a chat about one pull
 * request, or about a project, comes before both; neither ever merges.
 *
 * What it decides — which box can be changed, Save on or off, what Save
 * sends — is code-watch-form.model.ts, tested in node.
 */

import { useReducer } from 'react';
import type { CodeWatchPrefs } from '@renkei/user-prefs/prefs';
import { buttonClass, cardClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import { logFailedResponse } from '@/lib/client-logger';
import {
  canFix,
  canSave,
  codeWatchFormReducer,
  initCodeWatchForm,
  requestBody,
  saveLabel,
} from './code-watch-form.model';

export default function CodeWatchForm({ initial }: { initial: CodeWatchPrefs }) {
  const [state, dispatch] = useReducer(codeWatchFormReducer, initial, initCodeWatchForm);

  async function save() {
    const body = requestBody(state);
    dispatch({ type: 'saving' });
    try {
      const response = await fetch(`/api/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        dispatch({ type: 'saved', prefs: body.codeWatch });
      } else {
        await logFailedResponse('preferences', 'could not save pull request watching', response);
        dispatch({ type: 'save-failed' });
      }
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'save-failed' });
    }
  }

  return (
    <section aria-labelledby="code-watch-heading" className={cardClass()}>
      <h3 id="code-watch-heading" className="font-semibold">
        Pull requests
      </h3>
      <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">
        What a chat does on its own about a pull request it opens. It never merges one unless you
        ask.
      </p>

      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={state.watchPipelines}
          onChange={(event) => dispatch({ type: 'watchSet', on: event.target.checked })}
        />
        <span>
          Watch the pipeline
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            The chat is woken when the pipeline passes or fails, when someone approves it, asks for
            changes or comments, and when it is merged or declined, and says what happened. A watch
            ends on its own after a week with no news. Tell a chat to skip it for one project and it
            will.
          </span>
        </span>
      </label>

      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={state.fixFailures}
          disabled={!canFix(state)}
          onChange={(event) => dispatch({ type: 'fixSet', on: event.target.checked })}
        />
        <span className={canFix(state) ? undefined : 'text-gray-400 dark:text-gray-500'}>
          Fix a failing pipeline
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            Off: the chat says what failed and waits for you. On: it may push a fix to the pull
            request’s branch, a few tries at most.
          </span>
        </span>
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave(state)}
          className={buttonClass()}
        >
          {saveLabel(state)}
        </button>
        {state.status === 'saved' ? <span className="text-sm text-green-700">Saved.</span> : null}
        {state.status === 'failed' ? (
          <span className="text-sm text-red-600 dark:text-red-400">Could not save.</span>
        ) : null}
      </div>
    </section>
  );
}
