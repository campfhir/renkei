'use client';

/**
 * The "Report a problem" dialog (report-problem.model.ts says what it
 * sends). Opened from the account menu and from the error page.
 */

import { useReducer } from 'react';
import { Button, Notice, Textarea } from '@renkei/ui';
import { isRecord, isString } from '@renkei/guards';
import Modal from '@/components/modal';
import {
  canSendReport,
  initReportProblem,
  reportProblemReducer,
  reportRequest,
} from './report-problem.model';

const NOT_SENT = 'Your report was not sent. Try again in a moment.';

export default function ReportProblem({
  reference = null,
  onClose,
}: {
  /** An error page's reference, to open the report with. */
  reference?: string | null;
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(reportProblemReducer, reference, initReportProblem);

  async function send() {
    if (!canSendReport(state)) return;
    dispatch({ type: 'sent' });
    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          reportRequest(state, {
            page: `${window.location.pathname}${window.location.search}`,
            browser: window.navigator.userAgent,
          })
        ),
      });
      if (response.ok) {
        dispatch({ type: 'answered', ok: true });
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      dispatch({
        type: 'answered',
        ok: false,
        error: isRecord(body) && isString(body.error) ? body.error : NOT_SENT,
      });
    } catch {
      dispatch({ type: 'answered', ok: false, error: NOT_SENT });
    }
  }

  return (
    <Modal
      title="Report a problem"
      subtitle="Goes to your organization’s administrators."
      onClose={onClose}
    >
      {state.status === 'sent' ? (
        <div className="space-y-3" data-testid="report-problem-sent">
          <Notice tone="success">Your report was sent.</Notice>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3" data-testid="report-problem-form">
          <Textarea
            rows={5}
            autoFocus
            aria-label="What went wrong?"
            placeholder="What went wrong?"
            value={state.comment}
            onChange={(event) => dispatch({ type: 'commentChanged', comment: event.target.value })}
          />
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={state.includeActivity}
              onChange={(event) =>
                dispatch({ type: 'includeActivityChanged', on: event.target.checked })
              }
            />
            <span className="min-w-0">
              Include my recent activity
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                Your warnings and errors from the last half hour.
              </span>
            </span>
          </label>
          {state.error ? <Notice tone="error">{state.error}</Notice> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              data-testid="report-problem-send"
              disabled={!canSendReport(state)}
              onClick={() => void send()}
            >
              {state.status === 'sending' ? 'Sending…' : 'Send'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
