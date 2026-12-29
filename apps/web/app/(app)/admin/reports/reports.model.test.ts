import type { ReportView } from '@/lib/reports/view';
import {
  emptyMessage,
  filterCounts,
  initReports,
  openReport,
  reportsReducer,
  reportTone,
  shownReports,
  type ReportsAction,
  type ReportsState,
} from './reports.model';

function report(id: string, kind: 'issue' | 'rating', rating: 'up' | 'down' | null): ReportView {
  return {
    id,
    kind,
    rating,
    comment: `comment ${id}`,
    page: null,
    chatId: null,
    turnKey: null,
    model: null,
    reporter: 'Ada (ada@example.com)',
    reporterSubject: 'ada',
    createdAt: '2026-06-01T12:00:00.000Z',
    browser: null,
    activity: null,
    tools: [],
    prompt: null,
    reply: null,
  };
}

const REPORTS = [
  report('i1', 'issue', null),
  report('d1', 'rating', 'down'),
  report('d2', 'rating', 'down'),
  report('u1', 'rating', 'up'),
];

const start = (open: string | null = null, kind: string | null = null) =>
  initReports({ reports: REPORTS, open, kind });
const fold = (actions: ReportsAction[], from: ReportsState = start()) =>
  actions.reduce(reportsReducer, from);
const ids = (state: ReportsState) => shownReports(state).map((item) => item.id);

describe('the list of reports', () => {
  it('shows everything to begin with, and each kind on its own', () => {
    expect(ids(start())).toEqual(['i1', 'd1', 'd2', 'u1']);
    expect(ids(fold([{ type: 'filtered', filter: 'issue' }]))).toEqual(['i1']);
    expect(ids(fold([{ type: 'filtered', filter: 'down' }]))).toEqual(['d1', 'd2']);
    expect(ids(fold([{ type: 'filtered', filter: 'up' }]))).toEqual(['u1']);
    expect(filterCounts(start())).toEqual({ all: 4, issue: 1, down: 2, up: 1 });
  });

  it('a notification about a problem opens that report', () => {
    expect(openReport(start('i1'))?.id).toBe('i1');
    expect(openReport(start('gone'))).toBeNull();
  });

  it('the hourly ratings notification lands on the thumbs down', () => {
    expect(start(null, 'rating').filter).toBe('down');
  });

  it('says when nothing was reported, and when none is of the kind shown', () => {
    expect(emptyMessage(start())).toBeNull();
    expect(emptyMessage(initReports({ reports: [], open: null, kind: null }))).toBe(
      'Nothing has been reported.'
    );
    const onlyIssue = initReports({ reports: [REPORTS[0]], open: null, kind: 'rating' });
    expect(emptyMessage(onlyIssue)).toBe('None of this kind.');
  });

  it('a problem and a thumbs down ask for a look; a thumbs up does not', () => {
    expect(reportTone(REPORTS[0])).toBe('amber');
    expect(reportTone(REPORTS[1])).toBe('red');
    expect(reportTone(REPORTS[3])).toBe('green');
  });
});

describe('removing a report', () => {
  it('takes it off the list and closes it', () => {
    const state = fold([
      { type: 'opened', id: 'd1' },
      { type: 'removeSent', id: 'd1' },
      { type: 'removeAnswered', ok: true },
    ]);
    expect(ids(state)).toEqual(['i1', 'd2', 'u1']);
    expect(state.openId).toBeNull();
    expect(state.removingId).toBeNull();
  });

  it('a refused removal keeps the report open and shows why', () => {
    const state = fold([
      { type: 'opened', id: 'd1' },
      { type: 'removeSent', id: 'd1' },
      { type: 'removeAnswered', ok: false, error: 'Not removed.' },
    ]);
    expect(ids(state)).toContain('d1');
    expect(state.openId).toBe('d1');
    expect(state.error).toBe('Not removed.');
  });

  it('the dialog stays while a removal is being asked', () => {
    const removing = fold([
      { type: 'opened', id: 'd1' },
      { type: 'removeSent', id: 'd1' },
    ]);
    expect(fold([{ type: 'closed' }], removing).openId).toBe('d1');
    expect(fold([{ type: 'removeSent', id: 'i1' }], removing).removingId).toBe('d1');
  });
});
