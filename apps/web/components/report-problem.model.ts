/**
 * "Report a problem": a few words to the organization's administrators,
 * with the person's own recent warnings and errors if they tick the box.
 *
 * Pure: the component (report-problem.tsx) makes the call.
 */

export interface ReportProblemState {
  comment: string;
  /** Unticked to begin with: activity goes only when the person says so. */
  includeActivity: boolean;
  status: 'writing' | 'sending' | 'sent';
  error: string | null;
}

export type ReportProblemAction =
  | { type: 'commentChanged'; comment: string }
  | { type: 'includeActivityChanged'; on: boolean }
  | { type: 'sent' }
  | { type: 'answered'; ok: true }
  | { type: 'answered'; ok: false; error: string };

/** `reference` is an error page's own (its digest): the report opens naming it. */
export function initReportProblem(reference: string | null): ReportProblemState {
  return {
    comment: reference ? `Reference ${reference}\n\n` : '',
    includeActivity: false,
    status: 'writing',
    error: null,
  };
}

export function reportProblemReducer(
  state: ReportProblemState,
  action: ReportProblemAction
): ReportProblemState {
  switch (action.type) {
    case 'commentChanged':
      return state.status === 'writing' ? { ...state, comment: action.comment } : state;
    case 'includeActivityChanged':
      return state.status === 'writing' ? { ...state, includeActivity: action.on } : state;
    case 'sent':
      return canSendReport(state) ? { ...state, status: 'sending', error: null } : state;
    case 'answered':
      if (state.status !== 'sending') return state;
      return action.ok
        ? { ...state, status: 'sent' }
        : { ...state, status: 'writing', error: action.error };
  }
}

/** Send waits for something said. */
export function canSendReport(state: ReportProblemState): boolean {
  return state.status === 'writing' && state.comment.trim() !== '';
}

/** What Send sends: the words, where the person was, and what they are using. */
export function reportRequest(
  state: ReportProblemState,
  at: { page: string; browser: string }
): Record<string, unknown> {
  return {
    comment: state.comment.trim(),
    includeActivity: state.includeActivity,
    page: at.page,
    browser: at.browser,
  };
}
