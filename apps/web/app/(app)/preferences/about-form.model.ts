/**
 * Preferences › Profile, About you (about-form.tsx): what the person has told
 * Renkei about themselves, as the markdown they keep. The text in the box,
 * the text as last saved, where a save stands, and the conversation that
 * helps them write it (chat/_components/about-sheet.tsx). What the form
 * decides — when Save is on, what it sends, what a refusal leaves on
 * screen, how much room is left, when the conversation is offered and what
 * its save does to the box — is here, and tested in about-form.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export interface AboutFormState {
  text: string;
  /** The document as the server holds it: Save is for a difference from this. */
  saved: string;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
  /** The conversation that helps them write it is open. */
  asking: boolean;
}

export type AboutFormAction =
  | { type: 'typed'; text: string }
  | { type: 'sent' }
  /** Saved: the server's copy, trimmed as it keeps it. */
  | { type: 'stored'; markdown: string }
  | { type: 'failed'; problem: string }
  | { type: 'chatOpened' }
  | { type: 'chatClosed' }
  /** The conversation saved the document: the server's copy as it now reads. */
  | { type: 'rewritten'; markdown: string };

export function initAboutForm(markdown: string): AboutFormState {
  return { text: markdown, saved: markdown, status: 'idle', problem: null, asking: false };
}

export function aboutFormReducer(state: AboutFormState, action: AboutFormAction): AboutFormState {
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
    case 'chatOpened':
      return { ...state, asking: true, problem: null };
    case 'chatClosed':
      return { ...state, asking: false };
    case 'rewritten':
      // Offered only with nothing unsaved in the box, so the box takes the new text whole.
      return { ...state, text: action.markdown, saved: action.markdown, status: 'saved' };
  }
}

function changed(state: AboutFormState): boolean {
  return state.text.trim() !== state.saved.trim();
}

export function canSave(state: AboutFormState, maxChars: number): boolean {
  return state.status !== 'saving' && changed(state) && state.text.length <= maxChars;
}

export function saveLabel(state: AboutFormState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** The count under the box: how much is written of what fits, and whether it is over. */
export function roomLeft(
  state: AboutFormState,
  maxChars: number
): { label: string; over: boolean } {
  return {
    label: `${state.text.length.toLocaleString('en-US')} / ${maxChars.toLocaleString('en-US')}`,
    over: state.text.length > maxChars,
  };
}

/** What Save PUTs to /api/preferences/context. */
export function requestBody(state: AboutFormState): { markdown: string } {
  return { markdown: state.text };
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}

/** The conversation works from the saved document, so it is offered only with no unsaved edits. */
export function canOpenChat(state: AboutFormState): boolean {
  return !state.asking && state.status !== 'saving' && !changed(state);
}
