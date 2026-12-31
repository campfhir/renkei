/**
 * Preferences › Profile, Your teams (team-notes-form.tsx): what the
 * person's chats carry of their teams, shown as it is, and their own notes
 * on it, which they edit. The notes in the box, the notes as last saved
 * and where a save stands. When Save is on, what it sends and what a
 * refusal leaves on screen is here, and tested in
 * team-notes-form.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export interface TeamNotesState {
  text: string;
  /** The notes as the server holds them: Save is for a difference from this. */
  saved: string;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
}

export type TeamNotesAction =
  | { type: 'typed'; text: string }
  | { type: 'sent' }
  /** Saved: the server's copy, trimmed as it keeps it. */
  | { type: 'stored'; markdown: string }
  | { type: 'failed'; problem: string };

export function initTeamNotes(notes: string): TeamNotesState {
  return { text: notes, saved: notes, status: 'idle', problem: null };
}

export function teamNotesReducer(state: TeamNotesState, action: TeamNotesAction): TeamNotesState {
  switch (action.type) {
    case 'typed':
      return { ...state, text: action.text, status: 'idle', problem: null };
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      // What was typed while the save was on its way stays in the box.
      return { ...state, saved: action.markdown, status: 'saved' };
    case 'failed':
      return { ...state, status: 'failed', problem: action.problem };
  }
}

export function canSave(state: TeamNotesState, maxChars: number): boolean {
  return (
    state.status !== 'saving' &&
    state.text.trim() !== state.saved.trim() &&
    state.text.length <= maxChars
  );
}

/** The count under the box: how much is written of what fits, and whether it is over. */
export function roomLeft(
  state: TeamNotesState,
  maxChars: number
): { label: string; over: boolean } {
  return {
    label: `${state.text.length.toLocaleString('en-US')} / ${maxChars.toLocaleString('en-US')}`,
    over: state.text.length > maxChars,
  };
}

/** What Save PUTs to /api/preferences/team-notes. */
export function requestBody(state: TeamNotesState): { markdown: string } {
  return { markdown: state.text };
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
