'use client';

/**
 * The second step of a password sign-in: a passkey, an authenticator
 * app's code or a recovery code. The rules are second-step.model.ts's.
 */

import { useReducer } from 'react';
import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { Button, buttonClass, Input, labelClass } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  canVerify,
  codeBody,
  init,
  METHOD_LABEL,
  methodsOf,
  reducer,
  type Available,
} from './second-step.model';

interface Answer {
  next?: string;
  code?: string;
}

export default function SecondStep({ available }: { available: Available }) {
  const [state, dispatch] = useReducer(reducer, available, init);

  async function answer(body: unknown) {
    const sent = await sendJsonFull<Answer>('/api/auth/password/second-step', 'POST', body);
    if (sent.error || !sent.data?.next) {
      dispatch({
        type: 'refused',
        error: sent.error ?? 'Could not sign in',
        over: sent.data?.code === 'attempt_over',
      });
      return;
    }
    window.location.assign(sent.data.next);
  }

  async function usePasskey() {
    dispatch({ type: 'sent' });
    const asked = await sendJsonFull<Answer & { options?: PublicKeyCredentialRequestOptionsJSON }>(
      '/api/auth/password/passkey-options',
      'POST'
    );
    if (asked.error || !asked.data?.options) {
      dispatch({
        type: 'refused',
        error: asked.error ?? 'Could not start',
        over: asked.data?.code === 'attempt_over',
      });
      return;
    }
    let passkey;
    try {
      passkey = await startAuthentication({ optionsJSON: asked.data.options });
    } catch {
      dispatch({ type: 'refused', error: 'The passkey was not used.', over: false });
      return;
    }
    await answer({ passkey });
  }

  const isCode = state.method !== 'passkey';
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Second step</h1>
      {isCode ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canVerify(state)) return;
            dispatch({ type: 'sent' });
            void answer(codeBody(state));
          }}
        >
          <div>
            <label className={labelClass} htmlFor="second-step-code">
              {state.method === 'totp' ? 'Code' : 'Recovery code'}
            </label>
            <Input
              id="second-step-code"
              className="w-full font-mono"
              autoFocus
              autoComplete={state.method === 'totp' ? 'one-time-code' : 'off'}
              inputMode={state.method === 'totp' ? 'numeric' : 'text'}
              value={state.code}
              disabled={state.over}
              onChange={(event) => dispatch({ type: 'codeChanged', code: event.target.value })}
            />
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={!canVerify(state)}>
            Verify
          </Button>
        </form>
      ) : (
        <Button
          size="lg"
          className="w-full"
          disabled={!canVerify(state)}
          onClick={() => void usePasskey()}
        >
          Use passkey
        </Button>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      {state.over ? (
        <a className={`${buttonClass('secondary', 'lg')} block text-center`} href="/sign-in">
          Sign in again
        </a>
      ) : (
        <div className="flex flex-wrap gap-2">
          {methodsOf(available)
            .filter((method) => method !== state.method)
            .map((method) => (
              <Button
                key={method}
                variant="quiet"
                size="sm"
                disabled={state.busy}
                onClick={() => dispatch({ type: 'methodChosen', method })}
              >
                {METHOD_LABEL[method]}
              </Button>
            ))}
        </div>
      )}
    </div>
  );
}
