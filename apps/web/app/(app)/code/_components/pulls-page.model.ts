/**
 * invariant: a failed read keeps what was shown and says why, with the host's
 * own words ("GitHub is not connected. …").
 */

import type { HostPullRequest } from '@/lib/code/repo-host';

export interface PullsState {
  /** invariant: null until the first read answers. */
  pullRequests: HostPullRequest[] | null;
  loadError: string | null;
  busy: boolean;
}

export const initialPulls: PullsState = { pullRequests: null, loadError: null, busy: false };

export type PullsAction =
  | { type: 'reading' }
  | { type: 'loaded'; pullRequests: HostPullRequest[] }
  | { type: 'loadFailed'; error: string };

export function pullsReducer(state: PullsState, action: PullsAction): PullsState {
  switch (action.type) {
    case 'reading':
      return { ...state, busy: true };
    case 'loaded':
      return { ...state, busy: false, pullRequests: action.pullRequests, loadError: null };
    case 'loadFailed':
      return { ...state, busy: false, loadError: action.error };
  }
}

export function pullsView(state: PullsState): 'error' | 'reading' | 'empty' | 'list' {
  if (state.loadError) return 'error';
  if (state.pullRequests === null) return 'reading';
  return state.pullRequests.length === 0 ? 'empty' : 'list';
}

export type PillTone = 'green' | 'purple' | 'gray';

export function pullStatePill(state: HostPullRequest['state']): { tone: PillTone; label: string } {
  if (state === 'merged') return { tone: 'purple', label: 'Merged' };
  if (state === 'declined' || state === 'closed') return { tone: 'gray', label: 'Closed' };
  return { tone: 'green', label: 'Open' };
}

export function pullTitle(pr: Pick<HostPullRequest, 'number' | 'title'>): string {
  return `#${pr.number} ${pr.title}`;
}

export function pullBranches(
  pr: Pick<HostPullRequest, 'sourceBranch' | 'destinationBranch'>
): string {
  return `${pr.sourceBranch} → ${pr.destinationBranch}`;
}
