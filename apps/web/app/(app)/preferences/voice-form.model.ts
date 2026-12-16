/**
 * why: choosing a language or a voice is the pickers' rule
 * (chat/_components/voice-picker.model.ts), the same as in the chat's speaker
 * menu, so it is not here.
 */

import type { VoicePrefs } from '@renkei/user-prefs/prefs';
import { changedFields } from '@/lib/prefs-patch';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

export interface VoicePrefsFormState {
  prefs: VoicePrefs;

  saved: VoicePrefs;
  status: SaveStatus;
}

export function initVoicePrefsForm(initial: VoicePrefs): VoicePrefsFormState {
  return { prefs: initial, saved: initial, status: 'idle' };
}

export type VoicePrefsFormAction =
  | { type: 'changed'; prefs: VoicePrefs }
  | { type: 'saving' }
  /** invariant: `patch` is what Save sent, not any edit made since. */
  | { type: 'saved'; patch: Partial<VoicePrefs> }
  | { type: 'save-failed' }
  /** invariant: sent once "Saved." has been up long enough (the component's two seconds). */
  | { type: 'saved-shown' };

export function voicePrefsFormReducer(
  state: VoicePrefsFormState,
  action: VoicePrefsFormAction
): VoicePrefsFormState {
  switch (action.type) {
    case 'changed':
      return { ...state, prefs: action.prefs, status: 'idle' };
    case 'saving':
      return { ...state, status: 'saving' };
    case 'saved':
      return { ...state, saved: { ...state.saved, ...action.patch }, status: 'saved' };
    case 'save-failed':
      return { ...state, status: 'failed' };
    case 'saved-shown':
      return state.status === 'saved' ? { ...state, status: 'idle' } : state;
  }
}

export function isDirty(state: VoicePrefsFormState): boolean {
  return JSON.stringify(state.prefs) !== JSON.stringify(state.saved);
}

/** invariant: only the fields changed since the last save. */
export function voicePatch(state: VoicePrefsFormState): Partial<VoicePrefs> {
  return changedFields(state.saved, state.prefs);
}

export function canSave(state: VoicePrefsFormState): boolean {
  return state.status !== 'saving' && isDirty(state);
}

/** example: "Speed: 1.25×". */
export function speedLabel(rate: number): string {
  return `Speed: ${rate.toFixed(2)}×`;
}

export function languageHint(detectLanguage: boolean): string {
  return detectLanguage
    ? 'The language replies are spoken in, which voices lead the list, and what is listened for when your language cannot be told.'
    : 'The language replies are spoken in and voice mode listens for, and which voices lead the list.';
}
