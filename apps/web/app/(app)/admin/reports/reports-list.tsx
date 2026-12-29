'use client';

/** Organization › Reports (reports.model.ts says what the screen does). */

import { useReducer } from 'react';
import { Badge, Button, Notice, cardClass, chipClass, insetClass } from '@renkei/ui';
import { isRecord, isString } from '@renkei/guards';
import Modal from '@/components/modal';
import LocalTime from '@/components/local-time';
import CopyDebugButton from '@/components/copy-debug-button';
import { reportLabel, reportMarkdown, reportSummary, type ReportView } from '@/lib/reports/view';
import {
  REPORT_FILTERS,
  emptyMessage,
  filterCounts,
  initReports,
  openReport,
  reportTone,
  reportsReducer,
  shownReports,
} from './reports.model';

/** The filter that is on. */
const PRESSED =
  'border-blue-600 bg-blue-600 font-medium text-white hover:bg-blue-600 dark:border-blue-500 dark:bg-blue-600 dark:text-white dark:hover:bg-blue-600';

const NOT_REMOVED = 'The report was not removed. Try again in a moment.';

function Quoted({ title, text }: { title: string; text: string }) {
  return (
    <section>
      <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400">{title}</h3>
      <p className={`${insetClass()} mt-1 max-h-60 overflow-y-auto text-sm whitespace-pre-wrap`}>
        {text}
      </p>
    </section>
  );
}

function Facts({ report }: { report: ReportView }) {
  const facts: [string, string][] = [];
  if (report.page) facts.push(['Page', report.page]);
  if (report.model) facts.push(['Model', report.model]);
  if (report.tools.length > 0) facts.push(['Tools', report.tools.join(', ')]);
  if (report.chatId) facts.push(['Chat', report.chatId]);
  if (report.browser) facts.push(['Browser', report.browser]);
  if (facts.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      {facts.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-gray-500 dark:text-gray-400">{name}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function ReportsList({
  reports,
  open,
  kind,
}: {
  reports: ReportView[];
  open: string | null;
  kind: string | null;
}) {
  const [state, dispatch] = useReducer(reportsReducer, { reports, open, kind }, initReports);
  const shown = shownReports(state);
  const counts = filterCounts(state);
  const empty = emptyMessage(state);
  const current = openReport(state);

  async function remove(id: string) {
    dispatch({ type: 'removeSent', id });
    try {
      const response = await fetch('/api/admin/reports', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
      });
      if (response.ok) {
        dispatch({ type: 'removeAnswered', ok: true });
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      dispatch({
        type: 'removeAnswered',
        ok: false,
        error: isRecord(body) && isString(body.error) ? body.error : NOT_REMOVED,
      });
    } catch {
      dispatch({ type: 'removeAnswered', ok: false, error: NOT_REMOVED });
    }
  }

  return (
    <div data-testid="reports-list">
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Kind">
        {REPORT_FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            aria-pressed={state.filter === filter.id}
            onClick={() => dispatch({ type: 'filtered', filter: filter.id })}
            className={`${chipClass()} ${state.filter === filter.id ? PRESSED : ''}`}
          >
            {filter.label} {counts[filter.id]}
          </button>
        ))}
      </div>

      {empty ? (
        <div className={`${cardClass('lg')} text-center text-sm text-gray-600 dark:text-gray-400`}>
          {empty}
        </div>
      ) : (
        <ul className={`${cardClass('none')} divide-y divide-gray-200 dark:divide-gray-800`}>
          {shown.map((report) => (
            <li key={report.id}>
              <button
                type="button"
                data-testid="report-row"
                onClick={() => dispatch({ type: 'opened', id: report.id })}
                className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-900"
              >
                <Badge tone={reportTone(report)} className="shrink-0">
                  {reportLabel(report)}
                </Badge>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {reportSummary(report) || (
                      <span className="text-gray-500 dark:text-gray-400">No comment</span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                    {report.reporter}
                  </span>
                </span>
                <LocalTime
                  at={report.createdAt}
                  className="shrink-0 text-xs text-gray-500 dark:text-gray-400"
                />
              </button>
            </li>
          ))}
        </ul>
      )}

      {current ? (
        <Modal
          title={reportLabel(current)}
          subtitle={
            <>
              {current.reporter} · <LocalTime at={current.createdAt} />
            </>
          }
          size="lg"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className="space-y-4" data-testid="report-detail">
            {current.comment ? <Quoted title="What they wrote" text={current.comment} /> : null}
            <Facts report={current} />
            {current.prompt ? <Quoted title="Their question" text={current.prompt} /> : null}
            {current.reply ? <Quoted title="The reply" text={current.reply} /> : null}
            {current.activity ? (
              <section>
                <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                  Their recent activity
                </h3>
                {current.activity.length === 0 ? (
                  <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                    No warnings or errors in the half hour before.
                  </p>
                ) : (
                  <ul
                    className={`${insetClass()} mt-1 max-h-60 space-y-1 overflow-y-auto font-mono text-xs`}
                  >
                    {current.activity.map((line, index) => (
                      <li key={index} className="break-words">
                        [{line.level}] {line.at} {line.message}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : null}
            {state.error ? <Notice tone="error">{state.error}</Notice> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <CopyDebugButton text={reportMarkdown(current)} label="Copy for a ticket" />
              <Button
                variant="danger"
                data-testid="report-remove"
                disabled={state.removingId !== null}
                onClick={() => void remove(current.id)}
              >
                {state.removingId ? 'Removing…' : 'Remove'}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
