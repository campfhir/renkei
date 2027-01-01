'use client';

import { useReducer } from 'react';
import { Button, insetClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendJsonFull } from '@/lib/fetch-json';
import { init, reducer, resetLinkUrl } from './password-reset-button.model';

/** Make a link with which a person who forgot their password chooses a new one. */
export default function PasswordResetButton({
  subject,
  displayName,
}: {
  subject: string;
  displayName: string;
}) {
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function make() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ link?: string }>(resetLinkUrl(subject), 'POST');
    if (sent.error || !sent.data?.link) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not make the link' });
      return;
    }
    dispatch({ type: 'made', link: sent.data.link });
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="secondary"
        size="sm"
        disabled={state.busy}
        onClick={() => void make()}
        data-testid={`password-reset-${subject}`}
      >
        Password reset link
      </Button>
      {state.error && (
        <span className="text-xs text-red-600" data-testid={`password-reset-error-${subject}`}>
          {state.error}
        </span>
      )}
      {state.link && (
        <Modal
          title="Password reset link"
          subtitle={displayName}
          onClose={() => dispatch({ type: 'closed' })}
        >
          <div className={`${insetClass()} flex items-center gap-3 p-3`}>
            <code className="min-w-0 flex-1 break-all font-mono text-sm" data-testid="reset-link">
              {state.link}
            </code>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (state.link) void navigator.clipboard.writeText(state.link);
                dispatch({ type: 'copied' });
              }}
            >
              {state.copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={() => dispatch({ type: 'closed' })}>Done</Button>
          </div>
        </Modal>
      )}
    </span>
  );
}
