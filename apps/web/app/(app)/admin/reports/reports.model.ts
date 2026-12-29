/**
 * Organization › Reports: what people reported and how they rated chat
 * replies, newest first. An administrator narrows the list to a kind,
 * opens one to read it and copy it into wherever such things are tracked,
 * and removes it once it is. Nothing here has a status: a report that has
 * been dealt with is removed.
 *
 * Pure: the component (reports-list.tsx) makes the calls.
 */

import type { ReportView } from '@/lib/reports/view';

export type ReportFilter = 'all' | 'issue' | 'down' | 'up';

export const REPORT_FILTERS: readonly { id: ReportFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'issue', label: 'Problems' },
  { id: 'down', label: 'Thumbs down' },
  { id: 'up', label: 'Thumbs up' },
];

export interface ReportsState {
  reports: ReportView[];
  filter: ReportFilter;
  /** The report open in the dialog. */
  openId: string | null;
  /** The report being removed, while the server is asked. */
  removingId: string | null;
  error: string | null;
}

export type ReportsAction =
  | { type: 'filtered'; filter: ReportFilter }
  | { type: 'opened'; id: string }
  | { type: 'closed' }
  | { type: 'removeSent'; id: string }
  | { type: 'removeAnswered'; ok: true }
  | { type: 'removeAnswered'; ok: false; error: string };

/**
 * `open` and `kind` come from the address a notification links to: one
 * report to open, or the ratings to show.
 */
export function initReports(input: {
  reports: ReportView[];
  open: string | null;
  kind: string | null;
}): ReportsState {
  const open = input.reports.find((report) => report.id === input.open) ?? null;
  return {
    reports: input.reports,
    // The hourly count is mostly thumbs down, and those are what to read.
    filter: input.kind === 'rating' ? 'down' : input.kind === 'issue' ? 'issue' : 'all',
    openId: open?.id ?? null,
    removingId: null,
    error: null,
  };
}

export function reportsReducer(state: ReportsState, action: ReportsAction): ReportsState {
  switch (action.type) {
    case 'filtered':
      return { ...state, filter: action.filter };
    case 'opened':
      return { ...state, openId: action.id, error: null };
    case 'closed':
      return state.removingId ? state : { ...state, openId: null, error: null };
    case 'removeSent':
      return state.removingId ? state : { ...state, removingId: action.id, error: null };
    case 'removeAnswered': {
      if (!state.removingId) return state;
      if (!action.ok) return { ...state, removingId: null, error: action.error };
      const gone = state.removingId;
      return {
        ...state,
        reports: state.reports.filter((report) => report.id !== gone),
        openId: state.openId === gone ? null : state.openId,
        removingId: null,
      };
    }
  }
}

function matches(report: ReportView, filter: ReportFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'issue') return report.kind === 'issue';
  return report.kind === 'rating' && report.rating === filter;
}

export function shownReports(state: ReportsState): ReportView[] {
  return state.reports.filter((report) => matches(report, state.filter));
}

/** How many each filter would show, for its chip. */
export function filterCounts(state: ReportsState): Record<ReportFilter, number> {
  const count = (filter: ReportFilter) =>
    state.reports.filter((report) => matches(report, filter)).length;
  return { all: count('all'), issue: count('issue'), down: count('down'), up: count('up') };
}

export function openReport(state: ReportsState): ReportView | null {
  return state.reports.find((report) => report.id === state.openId) ?? null;
}

/** What the list says when it shows nothing. */
export function emptyMessage(state: ReportsState): string | null {
  if (shownReports(state).length > 0) return null;
  return state.reports.length === 0 ? 'Nothing has been reported.' : 'None of this kind.';
}

/** The tone a row's badge takes: a problem and a thumbs down ask for a look. */
export function reportTone(report: Pick<ReportView, 'kind' | 'rating'>): 'amber' | 'red' | 'green' {
  if (report.kind === 'issue') return 'amber';
  return report.rating === 'up' ? 'green' : 'red';
}
