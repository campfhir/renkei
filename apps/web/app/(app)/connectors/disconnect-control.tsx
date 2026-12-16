'use client';

/**
 * why: this was near-identical copies of the same three-state widget (Jira,
 * JSM, Confluence, Bitbucket, Zoom, GitHub, Microsoft, WebEx). They differ
 * only in the endpoint, the button and confirm copy, and, for Jira's
 * `/api/mcp/...` route, how the error message is shaped.
 *
 * why: the error notice sits right under its own buttons, not at the top of
 * the card: a failed disconnect and the control that caused it belong
 * together.
 */

import { useReducer } from 'react';
import { useRouter } from 'next/navigation';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  UNREACHABLE,
  confirmLabel,
  disconnectReducer,
  disconnectRefusal,
  initialDisconnectState,
} from './disconnect-control.model';
import { buttonClass } from '@renkei/ui';

export default function DisconnectControl({
  endpoint,
  confirmText,
  buttonLabel,
  errorFields = ['error'],
}: {
  /** invariant: a DELETE on it revokes the grant. */
  endpoint: string;

  confirmText: React.ReactNode;
  /** example: "Disconnect Zoom". */
  buttonLabel: string;
  /**
   * invariant: the fields of a failed response body that carry its message,
   * tried in order.
   *
   * why: data, not a parse function: the cards that render this are server
   * components, and a function cannot cross into a client component. Passing
   * one failed the whole connectors page.
   */
  errorFields?: readonly string[];
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(disconnectReducer, initialDisconnectState);

  async function disconnect() {
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(endpoint, { method: 'DELETE' });
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const notice = disconnectRefusal(data, errorFields);
        reportFetchFailure('DELETE', endpoint, response.status, notice);
        dispatch({ type: 'failed', notice });
        return;
      }
      dispatch({ type: 'disconnected' });
      router.refresh();
    } catch (error) {
      reportFetchFailure('DELETE', endpoint, 0, UNREACHABLE, error);
      dispatch({ type: 'failed', notice: UNREACHABLE });
    }
  }

  return (
    <>
      {state.notice && (
        <p className="mt-3 rounded-md bg-gray-100 p-2 text-sm dark:bg-gray-900">{state.notice}</p>
      )}
      {state.confirming ? (
        <div className="mt-3 rounded-lg border border-red-300 p-3 dark:border-red-800">
          <p className="mb-3 text-sm">{confirmText}</p>
          <div className="flex gap-3">
            <button
              onClick={() => void disconnect()}
              disabled={state.busy}
              className={`${buttonClass('dangerSolid', 'lg')} flex-1`}
            >
              {confirmLabel(state)}
            </button>
            <button
              onClick={() => dispatch({ type: 'kept' })}
              disabled={state.busy}
              className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
            >
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => dispatch({ type: 'asked' })}
          className={`${buttonClass('danger', 'lg')} mt-3`}
        >
          {buttonLabel}
        </button>
      )}
    </>
  );
}
