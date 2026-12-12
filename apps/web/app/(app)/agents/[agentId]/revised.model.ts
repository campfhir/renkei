/**
 * The revised instructions an Improve report had drafted, looked over and
 * taken up on the bot's own page (revised-instructions.tsx).
 *
 * Improve's "Draft these fixes" has the bot's instructions rewritten to
 * the report's findings, as a draft that changes nothing by itself. This
 * is where its owner reads that draft, part by part, and either uses it
 * (the bot is saved with the new instructions; its tools, watches and
 * limits stay as they are) or leaves it. Tested in revised.model.test.ts.
 */

import { isRecord, isString } from '@renkei/guards';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface RevisedState {
  phase: 'closed' | 'loading' | 'shown' | 'saving';
  /** The draft's instructions, once read. */
  instructions: string | null;
  /** Why the draft could not be read or used. */
  error: string | null;
  /** The draft has been used: there is nothing more to review. */
  used: boolean;
}

export type RevisedAction =
  | { type: 'opened' }
  /** The draft as its route answered (`GET /api/agents/draft/{id}`). */
  | { type: 'arrived'; answer: unknown }
  | { type: 'closed' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: RevisedState = {
  phase: 'closed',
  instructions: null,
  error: null,
  used: false,
};

/** The instructions a finished draft holds, or null when it holds none to use. */
function instructionsIn(answer: unknown): string | null {
  if (!isRecord(answer) || !isRecord(answer.draft) || !isRecord(answer.draft.result)) return null;
  const written = answer.draft.result.instructions;
  return isString(written) && written.trim() ? written : null;
}

export function reducer(state: RevisedState, action: RevisedAction): RevisedState {
  switch (action.type) {
    case 'opened':
      return state.phase === 'closed' && !state.used ? { ...INITIAL, phase: 'loading' } : state;
    case 'arrived': {
      if (state.phase !== 'loading') return state;
      const instructions = instructionsIn(action.answer);
      return instructions
        ? { ...state, phase: 'shown', instructions }
        : { ...INITIAL, error: 'The revised instructions could not be read.' };
    }
    case 'closed':
      return state.phase === 'saving' ? state : { ...INITIAL, used: state.used };
    case 'saveStarted':
      return state.phase === 'shown' ? { ...state, phase: 'saving', error: null } : state;
    case 'saved':
      return { ...INITIAL, used: true };
    case 'saveFailed':
      return state.phase === 'saving'
        ? { ...state, phase: 'shown', error: `${action.message} Nothing was changed.` }
        : state;
  }
}

/** What "Use them" sends: the bot as it stands with the revised instructions. */
export function requestBody(agent: StoredAgent, state: RevisedState): AgentSaveBody | null {
  if (state.instructions === null) return null;
  return savePayloadOf(agent, { instructions: state.instructions, refreshDescription: true });
}
