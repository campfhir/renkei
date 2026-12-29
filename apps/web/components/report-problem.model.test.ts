import {
  canSendReport,
  initReportProblem,
  reportProblemReducer,
  reportRequest,
  type ReportProblemAction,
  type ReportProblemState,
} from './report-problem.model';

const fold = (actions: ReportProblemAction[], from: ReportProblemState = initReportProblem(null)) =>
  actions.reduce(reportProblemReducer, from);

describe('reporting a problem', () => {
  it('Send waits until something is said', () => {
    expect(canSendReport(initReportProblem(null))).toBe(false);
    expect(canSendReport(fold([{ type: 'commentChanged', comment: '   ' }]))).toBe(false);
    expect(canSendReport(fold([{ type: 'commentChanged', comment: 'Search is empty' }]))).toBe(
      true
    );
  });

  it('recent activity goes only when the box is ticked', () => {
    const written = fold([{ type: 'commentChanged', comment: ' Search is empty ' }]);
    const at = { page: '/chat', browser: 'Firefox' };
    expect(reportRequest(written, at)).toEqual({
      comment: 'Search is empty',
      includeActivity: false,
      page: '/chat',
      browser: 'Firefox',
    });
    const ticked = fold([{ type: 'includeActivityChanged', on: true }], written);
    expect(reportRequest(ticked, at).includeActivity).toBe(true);
  });

  it('a report from an error page opens naming its reference', () => {
    const state = initReportProblem('abc123');
    expect(state.comment).toBe('Reference abc123\n\n');
    expect(canSendReport(state)).toBe(true);
  });

  it('a sent report says so and takes no more', () => {
    const sent = fold([
      { type: 'commentChanged', comment: 'Broken' },
      { type: 'sent' },
      { type: 'answered', ok: true },
    ]);
    expect(sent.status).toBe('sent');
    expect(canSendReport(sent)).toBe(false);
    expect(fold([{ type: 'commentChanged', comment: 'More' }], sent).comment).toBe('Broken');
  });

  it('a refused report keeps the words and shows why', () => {
    const refused = fold([
      { type: 'commentChanged', comment: 'Broken' },
      { type: 'includeActivityChanged', on: true },
      { type: 'sent' },
      { type: 'answered', ok: false, error: 'Not sent.' },
    ]);
    expect(refused).toEqual({
      comment: 'Broken',
      includeActivity: true,
      status: 'writing',
      error: 'Not sent.',
    });
    expect(canSendReport(refused)).toBe(true);
  });

  it('Send with nothing written sends nothing', () => {
    expect(fold([{ type: 'sent' }]).status).toBe('writing');
  });
});
