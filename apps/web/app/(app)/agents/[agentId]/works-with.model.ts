/**
 * "Works with" on a bot's page (works-with.tsx): the owner's other bots
 * this one may hand part of a task to. Adding or taking one off saves at
 * once, so this says what the card shows while a save is on its way, what
 * the picker offers, what the save sends, and what a refused save leaves
 * on screen. Tested in works-with.model.test.ts.
 */

import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

/** One of the owner's other bots, as far as the card draws it. */
export interface OtherBot {
  id: string;
  name: string;
}

export interface WorksWithState {
  /** The teammates as the server last had them. */
  saved: string[];
  /** The teammates as the card shows them: `saved`, with a change on its way laid over. */
  shown: string[];
  /** A save is on its way; nothing else can be changed until it is answered. */
  saving: boolean;
  /** Why the last save was refused, until the next change. */
  error: string | null;
  /** The list of bots to add is open. */
  picking: boolean;
}

export type WorksWithAction =
  | { type: 'openPicker' }
  | { type: 'closePicker' }
  | { type: 'add'; id: string }
  | { type: 'remove'; id: string }
  | { type: 'saved' }
  | { type: 'failed'; message: string };

export function init(teammates: readonly string[]): WorksWithState {
  return {
    saved: [...teammates],
    shown: [...teammates],
    saving: false,
    error: null,
    picking: false,
  };
}

export function reducer(state: WorksWithState, action: WorksWithAction): WorksWithState {
  switch (action.type) {
    case 'openPicker':
      return state.saving ? state : { ...state, picking: true };
    case 'closePicker':
      return { ...state, picking: false };
    case 'add':
      // One save at a time, and a bot is a teammate once.
      if (state.saving || state.shown.includes(action.id)) return state;
      return {
        ...state,
        shown: [...state.shown, action.id],
        saving: true,
        error: null,
        picking: false,
      };
    case 'remove':
      if (state.saving || !state.shown.includes(action.id)) return state;
      return {
        ...state,
        shown: state.shown.filter((id) => id !== action.id),
        saving: true,
        error: null,
      };
    case 'saved':
      return { ...state, saved: state.shown, saving: false };
    case 'failed':
      // The change did not happen, so the card goes back to what is stored.
      return { ...state, shown: state.saved, saving: false, error: action.message };
  }
}

/**
 * The teammates as chips, in the order they were added. A teammate that
 * is not among the owner's bots any more (deleted since) has no chip.
 */
export function teammatesOf(state: WorksWithState, others: readonly OtherBot[]): OtherBot[] {
  return state.shown.flatMap((id) => others.filter((bot) => bot.id === id));
}

/** What the picker offers: the owner's other bots not yet chosen, in the order given. */
export function offered(state: WorksWithState, others: readonly OtherBot[]): OtherBot[] {
  return others.filter((bot) => !state.shown.includes(bot.id));
}

/** Add is there to press while there is a bot left to add and no save on its way. */
export function canAdd(state: WorksWithState, others: readonly OtherBot[]): boolean {
  return !state.saving && offered(state, others).length > 0;
}

/**
 * What the save sends: the whole bot as it stands with its teammates
 * replaced (the save replaces everything). A teammate the owner no longer
 * has is left out, since the server refuses a bot that is not theirs and
 * would refuse every later change with it.
 */
export function requestBody(
  agent: StoredAgent,
  state: WorksWithState,
  others: readonly OtherBot[]
): AgentSaveBody {
  return savePayloadOf(agent, { teammates: teammatesOf(state, others).map((bot) => bot.id) });
}

/** The line under the chips when a save was refused. */
export function errorLine(state: WorksWithState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
