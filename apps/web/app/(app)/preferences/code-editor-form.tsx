'use client';

/**
 * How the code pane behaves: whether files flash when they change in the
 * checkout. The tree and the editor follow the checkout either way.
 *
 * What it decides — Save on or off, what Save sends — is
 * code-editor-form.model.ts, tested in node.
 */

import { useReducer } from 'react';
import type { CodeEditorPrefs } from '@renkei/user-prefs/prefs';
import { buttonClass, cardClass } from '@renkei/ui';
import { reportFetchFailure } from '@/lib/fetch-json';
import { logFailedResponse } from '@/lib/client-logger';
import {
  canSave,
  codeEditorFormReducer,
  initCodeEditorForm,
  requestBody,
  saveLabel,
} from './code-editor-form.model';

export default function CodeEditorForm({ initial }: { initial: CodeEditorPrefs }) {
  const [state, dispatch] = useReducer(codeEditorFormReducer, initial, initCodeEditorForm);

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
        dispatch({ type: 'saved', prefs: body.codeEditor });
      } else {
        await logFailedResponse('preferences', 'could not save the code pane preference', response);
        dispatch({ type: 'save-failed' });
      }
    } catch (error) {
      reportFetchFailure('PATCH', '/api/preferences', 0, 'Could not reach the server', error);
      dispatch({ type: 'save-failed' });
    }
  }

  return (
    <section aria-labelledby="code-editor-heading" className={cardClass()}>
      <h3 id="code-editor-heading" className="font-semibold">
        Code pane
      </h3>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={state.flashChanges}
          onChange={(event) => dispatch({ type: 'flashSet', on: event.target.checked })}
        />
        <span>
          Flash changed files
          <span className="block text-xs text-gray-500 dark:text-gray-400">
            When a file changes in the checkout, its row flashes for a few seconds: green for added,
            amber for changed, red for deleted. The editor’s border flashes when it is the file you
            have open. Off, files still update as they change, without the flash.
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
