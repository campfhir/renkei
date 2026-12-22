/**
 * The Code pane section of Preferences › Code spaces
 * (code-editor-form.tsx), with no network or React: whether files flash
 * when they change in the checkout. Tested in
 * code-editor-form.model.test.ts.
 */

import type { CodeEditorPrefs } from '@renkei/user-prefs/prefs';

export interface CodeEditorFormState {
  flashChanges: boolean;
  /** What the server holds: Save is for a difference from this. */
  saved: CodeEditorPrefs;
  status: 'idle' | 'saving' | 'saved' | 'failed';
}

export type CodeEditorFormAction =
  | { type: 'flashSet'; on: boolean }
  | { type: 'saving' }
  | { type: 'saved'; prefs: CodeEditorPrefs }
  | { type: 'save-failed' };

export function initCodeEditorForm(initial: CodeEditorPrefs): CodeEditorFormState {
  return { ...initial, saved: initial, status: 'idle' };
}

export function codeEditorFormReducer(
  state: CodeEditorFormState,
  action: CodeEditorFormAction
): CodeEditorFormState {
  switch (action.type) {
    case 'flashSet':
      return { ...state, flashChanges: action.on, status: 'idle' };
    case 'saving':
      return { ...state, status: 'saving' };
    case 'saved':
      return { ...state, ...action.prefs, saved: action.prefs, status: 'saved' };
    case 'save-failed':
      return { ...state, status: 'failed' };
  }
}

export function canSave(state: CodeEditorFormState): boolean {
  return state.status !== 'saving' && state.flashChanges !== state.saved.flashChanges;
}

export function saveLabel(state: CodeEditorFormState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** What Save PATCHes to /api/preferences. */
export function requestBody(state: CodeEditorFormState): { codeEditor: CodeEditorPrefs } {
  return { codeEditor: { flashChanges: state.flashChanges } };
}
