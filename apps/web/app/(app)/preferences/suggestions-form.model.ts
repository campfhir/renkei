/**
 * The Suggestions switch on Preferences › Chats (suggestions-form.tsx):
 * whether chats suggest what to ask next. A press saves at once; a save
 * that fails puts the switch back where the server has it. Tested in
 * suggestions-form.model.test.ts.
 */

export interface SuggestionsFormState {
  enabled: boolean;
  /** What the server holds: where a failed save puts the switch back. */
  saved: boolean;
  saving: boolean;
  failed: boolean;
}

export type SuggestionsFormAction =
  { type: 'switched'; on: boolean } | { type: 'stored' } | { type: 'failed' };

export function initSuggestionsForm(enabled: boolean): SuggestionsFormState {
  return { enabled, saved: enabled, saving: false, failed: false };
}

export function suggestionsFormReducer(
  state: SuggestionsFormState,
  action: SuggestionsFormAction
): SuggestionsFormState {
  switch (action.type) {
    case 'switched':
      // One save at a time: a press while one is on its way is not taken.
      if (state.saving || action.on === state.enabled) return state;
      return { ...state, enabled: action.on, saving: true, failed: false };
    case 'stored':
      return { ...state, saved: state.enabled, saving: false };
    case 'failed':
      return { ...state, enabled: state.saved, saving: false, failed: true };
  }
}

/** What a press PATCHes to /api/preferences. */
export function requestBody(on: boolean): { suggestions: { enabled: boolean } } {
  return { suggestions: { enabled: on } };
}
