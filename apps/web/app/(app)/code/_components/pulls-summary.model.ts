/**
 * why: when the host cannot be read, its own reason is shown on the card rather
 * than hiding it. "GitHub is not connected. Connect it on the Connectors page,
 * then try again." is what a person needs to see.
 */

import type { HostPullRequest } from '@/lib/code/repo-host';

export interface Summary {
  openCount: number;
  hasMore: boolean;
  mostRecent: HostPullRequest | null;
}

export interface PullsSummaryState {
  summary: Summary | null;
  error: string | null;
}

export const initialPullsSummary: PullsSummaryState = { summary: null, error: null };

export type PullsSummaryAction =
  { type: 'loaded'; summary: Summary } | { type: 'loadFailed'; error: string | null };

export const FALLBACK_ERROR = 'Pull requests could not be read.';

export function pullsSummaryReducer(
  state: PullsSummaryState,
  action: PullsSummaryAction
): PullsSummaryState {
  switch (action.type) {
    case 'loaded':
      return { summary: action.summary, error: null };
    case 'loadFailed':
      return { ...state, error: action.error ?? FALLBACK_ERROR };
  }
}

export function summaryView(state: PullsSummaryState): 'error' | 'reading' | 'recent' | 'none' {
  if (state.error) return 'error';
  if (state.summary === null) return 'reading';
  return state.summary.mostRecent ? 'recent' : 'none';
}

export function openCountPill(summary: Summary): { tone: 'green' | 'gray'; label: string } {
  return {
    tone: summary.openCount > 0 ? 'green' : 'gray',
    label: `${summary.openCount}${summary.hasMore ? '+' : ''} open`,
  };
}
