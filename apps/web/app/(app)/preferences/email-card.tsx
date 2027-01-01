'use client';

/**
 * Preferences › Profile, your email: its address, whether it is verified,
 * and the dialog that proves it with a mailed code. The rules are
 * email-card.model.ts's.
 */

import { useReducer } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, cardClass, Input, labelClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  canConfirm,
  canSendCode,
  canVerify,
  confirmBody,
  init,
  reducer,
  sendBody,
  type EmailStatus,
} from './email-card.model';

const ROUTE = '/api/preferences/email';

export default function EmailCard({ initial }: { initial: EmailStatus }) {
  const [state, dispatch] = useReducer(reducer, initial, init);
  const router = useRouter();
  const { status, step } = state;

  async function send() {
    dispatch({ type: 'sending' });
    const sent = await sendJsonFull<{ sent?: boolean }>(ROUTE, 'POST', sendBody(state));
    if (sent.error || !sent.data?.sent) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not send' });
      return;
    }
    dispatch({ type: 'sent' });
  }

  async function confirm() {
    dispatch({ type: 'sending' });
    const checked = await sendJsonFull<EmailStatus>(ROUTE, 'PUT', confirmBody(state));
    if (checked.error || !checked.data?.verified) {
      dispatch({ type: 'refused', error: checked.error ?? 'Could not verify' });
      return;
    }
    dispatch({ type: 'verified', status: checked.data });
    // The rest of the app is open now: the menu and the notice above follow.
    router.refresh();
  }

  const error = state.error && (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {state.error}
    </p>
  );

  return (
    <section aria-labelledby="profile-email" className={`${cardClass()} flex items-center gap-3`}>
      <div className="min-w-0 flex-1">
        <h2 id="profile-email" className="text-sm font-semibold">
          Email
        </h2>
        <p className="mt-1 break-all text-sm" data-testid="profile-email-address">
          {status.email || 'Not given'}
        </p>
      </div>
      <Badge tone={status.verified ? 'green' : 'amber'}>
        {status.verified ? 'Verified' : 'Not verified'}
      </Badge>
      {canVerify(state) && (
        <Button variant="secondary" size="sm" onClick={() => dispatch({ type: 'opened' })}>
          Verify
        </Button>
      )}

      {step?.kind === 'address' && (
        <Modal title="Verify your email" size="sm" onClose={() => dispatch({ type: 'closed' })}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSendCode(state)) void send();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="verify-email">
                Email
              </label>
              <Input
                id="verify-email"
                type="email"
                className="w-full"
                autoComplete="email"
                value={step.email}
                onChange={(event) => dispatch({ type: 'emailTyped', email: event.target.value })}
              />
            </div>
            {error}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canSendCode(state)}>
                Send code
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {step?.kind === 'code' && (
        <Modal
          title="Verify your email"
          subtitle={step.email}
          size="sm"
          onClose={() => dispatch({ type: 'closed' })}
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (canConfirm(state)) void confirm();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="verify-code">
                Code
              </label>
              <Input
                id="verify-code"
                className="w-full font-mono"
                autoComplete="one-time-code"
                inputMode="numeric"
                value={step.code}
                onChange={(event) => dispatch({ type: 'codeTyped', code: event.target.value })}
              />
            </div>
            {error}
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="quiet"
                disabled={state.busy}
                onClick={() => dispatch({ type: 'backToAddress' })}
              >
                Change address
              </Button>
              <Button type="submit" disabled={!canConfirm(state)}>
                Verify
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
