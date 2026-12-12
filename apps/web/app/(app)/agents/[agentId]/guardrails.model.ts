/**
 * A bot's guardrails on "What it may do" (guardrails-editor.tsx): its
 * standing rules, which win where they and its instructions disagree and
 * go in full with every model call. Its owner changes them in place: Edit
 * turns them into a box, Save sends the bot with them (PUT
 * /api/agents/{id}), and a box left empty means it has none. Tested in
 * guardrails.model.test.ts.
 */

import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface GuardrailsState {
  /** The rules as typed while editing; null while only shown. */
  typed: string | null;
  saving: boolean;
  /** Why the last save was refused, until the next change. */
  error: string | null;
}

export type GuardrailsAction =
  | { type: 'editStarted'; guardrails: string | null }
  | { type: 'typed'; text: string }
  | { type: 'cancelled' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: GuardrailsState = { typed: null, saving: false, error: null };

export function reducer(state: GuardrailsState, action: GuardrailsAction): GuardrailsState {
  switch (action.type) {
    case 'editStarted':
      return state.saving ? state : { ...INITIAL, typed: action.guardrails ?? '' };
    case 'typed':
      return state.typed === null || state.saving
        ? state
        : { ...state, typed: action.text, error: null };
    case 'cancelled':
      return state.saving ? state : INITIAL;
    case 'saveStarted':
      return state.typed !== null && !state.saving
        ? { ...state, saving: true, error: null }
        : state;
    case 'saved':
      return INITIAL;
    case 'saveFailed':
      return { ...state, saving: false, error: action.message };
  }
}

/** The rules as they would be stored: trimmed, and none at all when the box is empty. */
function storedOf(typed: string): string | null {
  return typed.trim() ? typed.trim() : null;
}

/** Save is there to press when the box says something other than what is stored. */
export function canSave(state: GuardrailsState, stored: string | null): boolean {
  if (state.typed === null || state.saving) return false;
  return storedOf(state.typed) !== storedOf(stored ?? '');
}

/** What Save sends: the bot as it stands with its guardrails replaced. */
export function requestBody(agent: StoredAgent, state: GuardrailsState): AgentSaveBody | null {
  return state.typed === null ? null : savePayloadOf(agent, { guardrails: storedOf(state.typed) });
}

/** The line under the box when a save was refused. */
export function errorLine(state: GuardrailsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
