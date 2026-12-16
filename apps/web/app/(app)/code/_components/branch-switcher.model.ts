import { isRecord, isString } from '@renkei/guards';

export interface HostBranch {
  name: string;
  headSha: string;
}

export interface BranchState {
  /** invariant: null until the list answers. */
  branches: HostBranch[] | null;
  loadError: string | null;
  switching: boolean;
  discarding: boolean;
  /**
   * invariant: why the last switch or discard was refused; the notice shows
   * while there is one.
   */
  error: string | null;
  /** invariant: the refusal's code ('dirty', 'busy', …), when the route gave one. */
  errorCode: string | null;
  /** invariant: the branch a dirty tree refused, for Discard to retry. */
  pendingBranch: string | null;
  /** invariant: the branch the checkout is on, as shown: moved at once on a switch. */
  shown: string | null;
}

export type BranchAction =
  | { type: 'loaded'; branches: HostBranch[] }
  | { type: 'loadFailed'; error: string }
  | { type: 'switchStarted' }
  | { type: 'switchRefused'; branch: string; error: string; code: string | null }
  | { type: 'switched'; branch: string }
  | { type: 'discardStarted' }
  | { type: 'discardRefused'; error: string; code: string | null }
  | { type: 'discarded' }
  /** invariant: the space's own idea of the branch moved (a refresh). */
  | { type: 'branchChanged'; branch: string | null };

export function initialBranch(branch: string | null): BranchState {
  return {
    branches: null,
    loadError: null,
    switching: false,
    discarding: false,
    error: null,
    errorCode: null,
    pendingBranch: null,
    shown: branch,
  };
}

export function branchReducer(state: BranchState, action: BranchAction): BranchState {
  switch (action.type) {
    case 'loaded':
      return { ...state, branches: action.branches };
    case 'loadFailed':
      return { ...state, loadError: action.error };
    case 'switchStarted':
      return { ...state, switching: true, error: null, errorCode: null };
    case 'switchRefused':
      return {
        ...state,
        switching: false,
        error: action.error,
        errorCode: action.code,
        pendingBranch: action.code === 'dirty' ? action.branch : null,
      };
    case 'switched':
      // why: the list is read again next time the dialog opens.
      return {
        ...state,
        switching: false,
        shown: action.branch,
        branches: null,
        pendingBranch: null,
      };
    case 'discardStarted':
      return { ...state, discarding: true };
    case 'discardRefused':
      // why: the tree is still dirty as far as anyone knows: the offer stays.
      return { ...state, discarding: false, error: action.error };
    case 'discarded':
      return { ...state, discarding: false };
    case 'branchChanged':
      return { ...state, shown: action.branch };
  }
}

export function errorCodeOf(data: unknown): string | null {
  return isRecord(data) && isString(data.code) ? data.code : null;
}

export function canPick(state: BranchState, name: string): boolean {
  return name !== state.shown && !state.switching;
}

export function blockedNotice(state: BranchState): {
  message: string | null;
  /** invariant: null when a discard is no way through. */
  discard: string | null;
} | null {
  // invariant: every refusal is shown, with a code or without (a 500, an
  // unreachable server); only a dirty tree offers the discard.
  if (!state.error) return null;
  const offer = state.pendingBranch;
  return {
    message: state.error,
    discard: offer
      ? state.discarding
        ? 'Discarding…'
        : `Discard changes and switch to ${state.pendingBranch}`
      : null,
  };
}
