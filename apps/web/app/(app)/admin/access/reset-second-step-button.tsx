'use client';

import { useReducer } from 'react';
import { Button } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import { init, reducer, resetUrl } from './reset-second-step-button.model';

/** Clear a person's second step so their next password sign-in sets one up again. */
export default function ResetSecondStepButton({
  subject,
  displayName,
}: {
  subject: string;
  displayName: string;
}) {
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function reset() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ success?: boolean }>(resetUrl(subject), 'POST');
    if (sent.error || !sent.data?.success) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not reset' });
      return;
    }
    dispatch({ type: 'reset' });
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="secondary"
        size="sm"
        onClick={() => dispatch({ type: 'asked' })}
        data-testid={`reset-second-step-${subject}`}
      >
        Reset second step
      </Button>
      {state.outcome && (
        <span
          className={`text-xs ${state.outcome.kind === 'ok' ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}
          data-testid={`reset-second-step-outcome-${subject}`}
        >
          {state.outcome.text}
        </span>
      )}
      {state.asking && (
        <Modal
          title="Reset second step?"
          subtitle={displayName}
          size="sm"
          onClose={() => dispatch({ type: 'cancelled' })}
        >
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={state.busy}
              onClick={() => dispatch({ type: 'cancelled' })}
            >
              Cancel
            </Button>
            <Button variant="dangerSolid" disabled={state.busy} onClick={() => void reset()}>
              Reset
            </Button>
          </div>
        </Modal>
      )}
    </span>
  );
}
