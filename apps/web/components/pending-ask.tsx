'use client';

/**
 * The card a bot's ask puts in front of a person (lib/bots/pending-ask.ts):
 * a go-ahead for changes it has prepared, or a question. It is drawn where
 * the person meets the bot: in the chat that asked it, on the task's row
 * and on the task's page, so nobody is sent somewhere else to decide.
 *
 * The card says whose move it is, then what is asked: the bot's headline
 * and a line per change. Details, in the card's top corner, opens a dialog
 * with each change laid out in full. The
 * person whose decision it is gets Approve and Decline (or the question's
 * form) right on it; anyone else sees the same summary and who it is
 * waiting for, with nothing to press.
 *
 * Once the person has decided the card says so, and `onDecided` lets
 * whatever holds the card look at the bot again.
 */

import React, { useState } from 'react';
import ApprovalActions from '@/app/(app)/approval-actions';
import QuestionActions from '@/app/(app)/question-actions';
import Modal from './modal';
import ProposedCall from './proposed-call';
import {
  NOTHING_UNTIL_APPROVED,
  askHeading,
  decidedLine,
  type PendingAsk,
} from '@/lib/bots/pending-ask';

export default function PendingAskCard({
  ask,
  onDecided,
}: {
  ask: PendingAsk;
  /** The person decided: look at the bot again. Without it the page is refreshed. */
  onDecided?: () => void;
}): React.ReactNode {
  const [decided, setDecided] = useState<'approve' | 'decline' | 'answer' | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const mine = ask.cardId !== null;
  const heading = askHeading(ask);
  const settle = (decision: 'approve' | 'decline' | 'answer'): void => {
    setDecided(decision);
    onDecided?.();
  };

  return (
    <section
      aria-label={heading}
      data-pending-ask={ask.kind}
      className={`max-w-xl overflow-hidden rounded-lg border bg-white text-sm dark:bg-gray-950 ${
        mine ? 'border-amber-300 dark:border-amber-800' : 'border-gray-200 dark:border-gray-800'
      }`}
    >
      <div
        className={`flex items-baseline justify-between gap-3 px-3 py-1.5 text-xs font-semibold ${
          mine
            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
            : 'bg-gray-50 text-gray-600 dark:bg-gray-900 dark:text-gray-400'
        }`}
      >
        <p>{heading}</p>
        {ask.kind === 'approval' && ask.details.length > 0 ? (
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="shrink-0 font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            Details
          </button>
        ) : null}
      </div>
      <div className="space-y-3 px-3 py-3">
        <p className="whitespace-pre-wrap break-words font-semibold text-gray-900 dark:text-gray-100">
          {ask.kind === 'approval' ? ask.headline : ask.message}
        </p>
        {ask.kind === 'approval' && ask.lines.length > 0 ? (
          <ul aria-label="What it will do" className="space-y-1.5">
            {ask.lines.map((line, index) => (
              <li key={index} className="flex gap-2">
                <span aria-hidden="true" className="text-gray-400">
                  •
                </span>
                <span className="min-w-0 break-words">
                  <span className="font-medium text-gray-900 dark:text-gray-100">{line.label}</span>
                  {line.about ? (
                    <span className="text-gray-600 dark:text-gray-400"> · {line.about}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {decided ? (
          <p role="status" className="font-medium text-gray-700 dark:text-gray-300">
            {decidedLine(decided)}
          </p>
        ) : ask.cardId === null ? null : ask.kind === 'approval' ? (
          <>
            <ApprovalActions itemId={ask.cardId} {...(onDecided ? { onDecided: settle } : {})} />
            <p className="text-xs text-gray-500 dark:text-gray-400">{NOTHING_UNTIL_APPROVED}</p>
          </>
        ) : (
          <QuestionActions
            itemId={ask.cardId}
            form={ask.form}
            {...(onDecided ? { onDecided: () => settle('answer') } : {})}
          />
        )}
      </div>
      {detailsOpen && ask.kind === 'approval' ? (
        <Modal
          title="What it will do"
          subtitle={ask.headline}
          size="lg"
          onClose={() => setDetailsOpen(false)}
        >
          <ol className="space-y-2 text-sm">
            {ask.details.map((action, index) => (
              <li
                key={`${index}-${action.tool}`}
                className="rounded-md border border-gray-200 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-900"
              >
                <p className="font-medium">{action.label}</p>
                {action.reason ? (
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-gray-600 dark:text-gray-400">
                    {action.reason}
                  </p>
                ) : null}
                <ProposedCall call={action.call} />
              </li>
            ))}
          </ol>
        </Modal>
      ) : null}
    </section>
  );
}
