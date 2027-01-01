'use client';

import { useReducer } from 'react';
import { Badge, Button } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import { init, reducer, showsUnverified, verifyUrl } from './verify-email-button.model';

/** Someone whose email is not verified, and the press that says it is theirs. */
export default function VerifyEmailButton({ subject }: { subject: string }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function verify() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ success?: boolean }>(verifyUrl(subject), 'POST');
    if (sent.error || !sent.data?.success) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not verify' });
      return;
    }
    dispatch({ type: 'verified' });
  }

  if (!showsUnverified(state)) {
    return (
      <Badge tone="green" size="sm" data-testid={`email-verified-${subject}`}>
        Email verified
      </Badge>
    );
  }
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      <Badge tone="amber" size="sm" data-testid={`email-unverified-${subject}`}>
        Email not verified
      </Badge>
      <Button
        variant="secondary"
        size="sm"
        disabled={state.busy}
        onClick={() => void verify()}
        data-testid={`verify-email-${subject}`}
      >
        Mark verified
      </Button>
      {state.error && <span className="text-xs text-red-600">{state.error}</span>}
    </span>
  );
}
