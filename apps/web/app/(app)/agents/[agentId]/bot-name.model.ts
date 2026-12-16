import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

/** invariant: the longest name the save takes. */
export const MAX_NAME_LENGTH = 200;

export interface NameState {
  /** invariant: null while the name is only shown, not edited. */
  typed: string | null;
  saving: boolean;

  error: string | null;
}

export type NameAction =
  | { type: 'editStarted'; name: string }
  | { type: 'typed'; name: string }
  | { type: 'cancelled' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: NameState = { typed: null, saving: false, error: null };

export function reducer(state: NameState, action: NameAction): NameState {
  switch (action.type) {
    case 'editStarted':
      return state.saving ? state : { ...INITIAL, typed: action.name };
    case 'typed':
      return state.typed === null || state.saving
        ? state
        : { ...state, typed: action.name, error: null };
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

export function canSave(state: NameState, stored: string): boolean {
  if (state.typed === null || state.saving) return false;
  const name = state.typed.trim();
  return name.length > 0 && name.length <= MAX_NAME_LENGTH && name !== stored;
}

export function requestBody(agent: StoredAgent, state: NameState): AgentSaveBody | null {
  return state.typed === null ? null : savePayloadOf(agent, { name: state.typed.trim() });
}

export function errorLine(state: NameState): string | null {
  return state.error ? `${state.error} Its name was not changed.` : null;
}
