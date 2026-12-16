/**
 * invariant: one save is in flight at a time. A change made during it is
 * saved after it with the newest text, and a failed save leaves the saved
 * copy behind so the next change tries again.
 */

export const SAVE_DELAY_MS = 800;

export function saveTiming(
  text: string,
  saved: string,
  enabled: boolean
): 'none' | 'now' | 'afterPause' {
  if (!enabled || text === saved) return 'none';
  // why: a send or a cancel clears the box, and a sent message must never come back as a draft.
  return text.length === 0 ? 'now' : 'afterPause';
}

export interface DraftSync {
  /** invariant: what the server holds, as far as this page knows. */
  saved: string;
  inflight: string | null;
  /** invariant: a save was asked for while one was in flight, so another goes once it answers. */
  again: boolean;
}

export const initialDraftSync = (saved: string): DraftSync => ({
  saved,
  inflight: null,
  again: false,
});

/** invariant: a null `save` sends nothing. */
export interface DraftStep {
  state: DraftSync;
  save: string | null;
}

function start(state: DraftSync, latest: string): DraftStep {
  if (latest === state.saved)
    return { state: { ...state, inflight: null, again: false }, save: null };
  return { state: { ...state, inflight: latest, again: false }, save: latest };
}

export function saveRequested(state: DraftSync, latest: string): DraftStep {
  if (state.inflight !== null) return { state: { ...state, again: true }, save: null };
  return start(state, latest);
}

export function saveAnswered(state: DraftSync, ok: boolean, latest: string): DraftStep {
  if (state.inflight === null) return { state, save: null };
  if (!ok) return { state: { ...state, inflight: null, again: false }, save: null };
  const saved = state.inflight;
  const settled = { saved, inflight: null, again: false };
  return state.again ? start(settled, latest) : { state: settled, save: null };
}
