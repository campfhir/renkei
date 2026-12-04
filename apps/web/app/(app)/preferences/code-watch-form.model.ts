/**
 * The Pull requests section of Preferences › Code projects
 * (code-watch-form.tsx), with no network or React: whether a code chat
 * watches the pipeline of a pull request it opens, and whether it may fix
 * a failing one, both without being asked. Fixing means nothing without
 * watching — a chat that is not woken has nothing to fix — so its box is
 * off limits while watching is off, and keeps what it was set to for when
 * watching comes back. Tested in code-watch-form.model.test.ts.
 */

import type { CodeWatchPrefs } from '@renkei/user-prefs/prefs';

export interface CodeWatchFormState {
  watchPipelines: boolean;
  fixFailures: boolean;
  /** What the server holds: Save is for a difference from this. */
  saved: CodeWatchPrefs;
  status: 'idle' | 'saving' | 'saved' | 'failed';
}

export type CodeWatchFormAction =
  | { type: 'watchSet'; on: boolean }
  | { type: 'fixSet'; on: boolean }
  | { type: 'saving' }
  | { type: 'saved'; prefs: CodeWatchPrefs }
  | { type: 'save-failed' };

export function initCodeWatchForm(initial: CodeWatchPrefs): CodeWatchFormState {
  return { ...initial, saved: initial, status: 'idle' };
}

export function codeWatchFormReducer(
  state: CodeWatchFormState,
  action: CodeWatchFormAction
): CodeWatchFormState {
  switch (action.type) {
    case 'watchSet':
      return { ...state, watchPipelines: action.on, status: 'idle' };
    case 'fixSet':
      return canFix(state) ? { ...state, fixFailures: action.on, status: 'idle' } : state;
    case 'saving':
      return { ...state, status: 'saving' };
    case 'saved':
      return { ...state, ...action.prefs, saved: action.prefs, status: 'saved' };
    case 'save-failed':
      return { ...state, status: 'failed' };
  }
}

/** The fix box can be changed only while watching is on. */
export function canFix(state: CodeWatchFormState): boolean {
  return state.watchPipelines;
}

function changed(state: CodeWatchFormState): boolean {
  return (
    state.watchPipelines !== state.saved.watchPipelines ||
    state.fixFailures !== state.saved.fixFailures
  );
}

export function canSave(state: CodeWatchFormState): boolean {
  return state.status !== 'saving' && changed(state);
}

export function saveLabel(state: CodeWatchFormState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** What Save PATCHes to /api/preferences. */
export function requestBody(state: CodeWatchFormState): { codeWatch: CodeWatchPrefs } {
  return { codeWatch: { watchPipelines: state.watchPipelines, fixFailures: state.fixFailures } };
}
