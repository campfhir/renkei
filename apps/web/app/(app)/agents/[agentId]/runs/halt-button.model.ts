/**
 * why: stuck runs (queued or running for over two hours) are closed out
 * directly, because a cancel never reaches them. The button asks first, because
 * halting cannot be undone and does not wait for the run to agree.
 */

export type HaltState =
  | { phase: 'idle' }
  | { phase: 'confirming' }
  | { phase: 'busy' }
  | { phase: 'done'; count: number }
  | { phase: 'failed'; error: string };

export type HaltAction =
  | { type: 'press' }
  | { type: 'keep' }
  | { type: 'confirm' }
  | { type: 'halted'; count: number }
  | { type: 'refused'; error: string };

export const initialHaltState: HaltState = { phase: 'idle' };

export function haltReducer(state: HaltState, action: HaltAction): HaltState {
  switch (action.type) {
    case 'press':
      return state.phase === 'idle' || state.phase === 'failed' ? { phase: 'confirming' } : state;
    case 'keep':
      return state.phase === 'confirming' ? { phase: 'idle' } : state;
    case 'confirm':
      return state.phase === 'confirming' ? { phase: 'busy' } : state;
    case 'halted':
      return state.phase === 'busy' ? { phase: 'done', count: action.count } : state;
    case 'refused':
      return state.phase === 'busy' ? { phase: 'failed', error: action.error } : state;
  }
}

/**
 * invariant: `single` is a button for one run (the run page); otherwise it
 * halts all of an agent's stuck runs.
 */
export function haltOutcome(state: HaltState, single: boolean): string | null {
  if (state.phase === 'failed') return state.error;
  if (state.phase !== 'done') return null;
  if (single) return state.count > 0 ? 'Halted.' : 'Nothing left to halt.';
  if (state.count === 0) return 'No stuck tasks left to halt.';
  return `Halted ${state.count} stuck task${state.count === 1 ? '' : 's'}.`;
}

export function haltQuestion(single: boolean): string {
  return single
    ? 'Halt this task? It stops where it is and cannot be resumed.'
    : 'Halt every task stuck for over two hours? They stop where they are and cannot be resumed.';
}
