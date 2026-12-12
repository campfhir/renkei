'use client';

import React, { useReducer } from 'react';
import { useRefresh } from '@/lib/use-refresh';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  approvalOutcome,
  approvalReducer,
  approvalRequest,
  initialApproval,
} from './approval-actions.model';
import { buttonClass, fieldClass } from '@renkei/ui';

/**
 * The decision controls of an APPROVAL card — a batch of actions an agent
 * staged, waiting on a person. Approve hands the whole batch to the action
 * executor, which makes the calls in order and reports each outcome back
 * to the agent; decline makes none of them. Either may carry a short
 * comment the agent reads with the outcome ("not this project — use OPS").
 *
 * There is deliberately no dismiss: a dismissed card would leave the run
 * waiting on a decision nobody can see anymore — declining is the "no",
 * and doing nothing lets the wait run out (none of the actions are made).
 *
 * A 502 still refreshes: the decision is durably recorded and the
 * worker's sweep resumes the run on its own — the warning is about
 * latency, not loss.
 *
 * On a server-rendered page a decision refreshes the page. A card that
 * keeps itself current (the one a bot's ask puts in a chat) passes
 * `onDecided` instead, and is told which way the person decided.
 */
export default function ApprovalActions({
  itemId,
  onDecided,
}: {
  itemId: string;
  onDecided?: (decision: 'approve' | 'decline') => void;
}): React.ReactNode {
  const { refresh, pending } = useRefresh();
  const [{ comment, busy, notice, error }, dispatch] = useReducer(approvalReducer, initialApproval);

  async function decide(decision: 'approve' | 'decline'): Promise<void> {
    const path = `/api/actionable-items/${itemId}/approval`;
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(approvalRequest(decision, comment)),
      });
      const body: unknown = await response.json().catch(() => null);
      const outcome = approvalOutcome(response.status, body);
      if (outcome.kind !== 'decided') {
        reportFetchFailure(
          'POST',
          path,
          response.status,
          outcome.kind === 'delayed' ? outcome.warning : outcome.error
        );
      }
      dispatch({ type: 'answered', outcome });
      if (outcome.kind === 'refused') return;
      if (onDecided) onDecided(decision);
      else refresh();
    } catch (failure) {
      reportFetchFailure('POST', path, 0, 'Could not reach the server', failure);
      dispatch({ type: 'unreachable' });
    }
  }

  return (
    <div className="space-y-2">
      <textarea
        value={comment}
        onChange={(event) => dispatch({ type: 'commentChanged', value: event.target.value })}
        rows={2}
        maxLength={10_000}
        placeholder="Add a note for the bot (optional)"
        aria-label="Comment"
        className={fieldClass('sm')}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => void decide('approve')}
          disabled={busy || pending}
          className={buttonClass()}
        >
          Approve
        </button>
        <button
          onClick={() => void decide('decline')}
          disabled={busy || pending}
          className={buttonClass('danger')}
        >
          Decline
        </button>
      </div>
      {notice && <p className="text-sm text-amber-700 dark:text-amber-300">{notice}</p>}
      {error && <p className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}
