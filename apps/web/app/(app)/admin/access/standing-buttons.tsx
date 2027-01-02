'use client';

import { useReducer } from 'react';
import { Button } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  deactivateQuestion,
  init,
  reducer,
  standingLabel,
  standingUrl,
  stoppedText,
  stopWebhooksQuestion,
  stopWebhooksUrl,
  type PressState,
} from './standing-buttons.model';

function Outcome({ state, testId }: { state: PressState; testId: string }) {
  if (state.error) return <span className="text-xs text-red-600">{state.error}</span>;
  if (!state.done) return null;
  return (
    <span className="text-xs text-green-700 dark:text-green-400" data-testid={testId}>
      {state.done}
    </span>
  );
}

/** Deactivate someone active, or put someone deactivated back. */
export function StandingButton({
  subject,
  displayName,
  deactivated,
}: {
  subject: string;
  displayName: string;
  deactivated: boolean;
}) {
  const { refresh, pending } = useRefresh();
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function press() {
    if (!deactivated && !window.confirm(deactivateQuestion(displayName))) return;
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ success?: boolean }>(
      standingUrl(subject, deactivated),
      'POST'
    );
    if (sent.error || !sent.data?.success) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not do that' });
      return;
    }
    dispatch({ type: 'done', text: deactivated ? 'Reactivated' : 'Deactivated' });
    refresh();
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant={deactivated ? 'secondary' : 'danger'}
        size="sm"
        disabled={state.busy || pending}
        onClick={() => void press()}
        data-testid={`standing-${subject}`}
      >
        {standingLabel(deactivated, state.busy)}
      </Button>
      <Outcome state={state} testId={`standing-outcome-${subject}`} />
    </span>
  );
}

/** Stop a person's webhooks now, without waiting for thirty days away. */
export function StopWebhooksButton({
  subject,
  displayName,
}: {
  subject: string;
  displayName: string;
}) {
  const { refresh, pending } = useRefresh();
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function press() {
    if (!window.confirm(stopWebhooksQuestion(displayName))) return;
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{
      success?: boolean;
      stopped?: Parameters<typeof stoppedText>[0];
    }>(stopWebhooksUrl(subject), 'POST');
    if (sent.error || !sent.data?.success) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not stop them' });
      return;
    }
    dispatch({ type: 'done', text: stoppedText(sent.data.stopped) });
    refresh();
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="secondary"
        size="sm"
        disabled={state.busy || pending}
        onClick={() => void press()}
        data-testid={`stop-webhooks-${subject}`}
      >
        {state.busy ? 'Stopping…' : 'Stop webhooks'}
      </Button>
      <Outcome state={state} testId={`stop-webhooks-outcome-${subject}`} />
    </span>
  );
}
