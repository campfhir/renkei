/**
 * invariant: guardrails are a bot's standing rules: they win where they and
 * its instructions disagree, and go in full with every model call. A box
 * left empty means it has none.
 */

import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface GuardrailsState {
  /** invariant: null while the rules are only shown, not edited. */
  typed: string | null;
  saving: boolean;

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

function storedOf(typed: string): string | null {
  return typed.trim() ? typed.trim() : null;
}

export function canSave(state: GuardrailsState, stored: string | null): boolean {
  if (state.typed === null || state.saving) return false;
  return storedOf(state.typed) !== storedOf(stored ?? '');
}

export function requestBody(agent: StoredAgent, state: GuardrailsState): AgentSaveBody | null {
  return state.typed === null ? null : savePayloadOf(agent, { guardrails: storedOf(state.typed) });
}

export function errorLine(state: GuardrailsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
