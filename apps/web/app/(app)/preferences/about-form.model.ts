/**
 * Preferences › Profile, About you (about-form.tsx): what the person has told
 * Renkei about themselves, as the markdown they keep. The text in the box,
 * the text as last saved, where a save stands, and the chat that helps
 * them write it. What the form decides — when Save is on, what it sends,
 * what a refusal leaves on screen, how much room is left, what the helping
 * chat opens with — is here, and tested in about-form.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

export interface AboutFormState {
  text: string;
  /** The document as the server holds it: Save is for a difference from this. */
  saved: string;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
  /** The helping chat is being made. */
  opening: boolean;
}

export type AboutFormAction =
  | { type: 'typed'; text: string }
  | { type: 'sent' }
  /** Saved: the server's copy, trimmed as it keeps it. */
  | { type: 'stored'; markdown: string }
  | { type: 'failed'; problem: string }
  | { type: 'chatAsked' }
  | { type: 'chatFailed' };

export function initAboutForm(markdown: string): AboutFormState {
  return { text: markdown, saved: markdown, status: 'idle', problem: null, opening: false };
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
    case 'chatAsked':
      return { ...state, opening: true, problem: null };
    case 'chatFailed':
      return { ...state, opening: false, problem: 'The chat could not be started.' };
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

/**
 * What the helping chat's box opens with, for the person to send: unsaved
 * edits are not in it, so the chat is offered only when there are none.
 */
export function chatOpener(state: AboutFormState): string {
  return state.saved.trim()
    ? 'Help me update what Renkei knows about me. Read what I have told you so far, ask me what has changed with a short form, then save the result.'
    : 'Help me tell Renkei about myself. Ask me what you need with a short form, then save the result.';
}

export function canOpenChat(state: AboutFormState): boolean {
  return !state.opening && state.status !== 'saving' && !changed(state);
}
