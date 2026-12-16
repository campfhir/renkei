/**
 * why: "Load more" widens the page rather than following a cursor (the host
 * adapter has no next-page token). Each press asks for PAGE more, from the
 * newest, and the answer's `hasMore` decides whether the button stays.
 *
 * invariant: a failed read keeps what was shown and says why.
 */

import type { HostCommit } from '@/lib/code/repo-host';

/** invariant: how many commits one press of "Load more" adds. */
export const PAGE = 30;

export interface CommitsState {
  /** invariant: null until the first read answers. */
  commits: HostCommit[] | null;
  hasMore: boolean;

  max: number;
  loadError: string | null;
  busy: boolean;
}

export const initialCommits: CommitsState = {
  commits: null,
  hasMore: false,
  max: PAGE,
  loadError: null,
  busy: false,
};

export type CommitsAction =
  | { type: 'reading' }
  | { type: 'loaded'; commits: HostCommit[]; hasMore: boolean }
  | { type: 'loadFailed'; error: string }
  | { type: 'loadMore' };

export function commitsReducer(state: CommitsState, action: CommitsAction): CommitsState {
  switch (action.type) {
    case 'reading':
      return { ...state, busy: true };
    case 'loaded':
      return {
        ...state,
        busy: false,
        commits: action.commits,
        hasMore: action.hasMore,
        loadError: null,
      };
    case 'loadFailed':
      return { ...state, busy: false, loadError: action.error };
    case 'loadMore':
      return { ...state, max: state.max + PAGE };
  }
}

export function commitsUrl(spaceId: string, max: number): string {
  return `/api/code/spaces/${spaceId}/commits?max=${max}`;
}

export function commitsView(state: CommitsState): 'error' | 'reading' | 'empty' | 'list' {
  if (state.loadError) return 'error';
  if (state.commits === null) return 'reading';
  return state.commits.length === 0 ? 'empty' : 'list';
}

export function shortSha(sha: string): string {
  return sha.slice(0, 12);
}

export function loadMoreButton(state: CommitsState): { label: string; disabled: boolean } | null {
  if (!state.hasMore) return null;
  return { label: state.busy ? 'Loading…' : 'Load more', disabled: state.busy };
}
