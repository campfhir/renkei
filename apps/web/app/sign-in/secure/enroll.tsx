'use client';

/**
 * Setting a second step up, before a first password sign-in ends: a
 * passkey or an authenticator app, then the recovery codes, shown once.
 * The rules are enroll.model.ts's.
 */

import { useReducer } from 'react';
import {
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { Button, buttonClass, Input, insetClass, labelClass } from '@renkei/ui';
import QrCode from '@/components/qr-code';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  canChoose,
  canConfirm,
  canFinish,
  codesText,
  confirmBody,
  init,
  passkeyAsk,
  reducer,
  secretToRead,
  type PasskeyDevice,
} from './enroll.model';

const ROUTE = '/api/auth/password/enroll';

interface Answer {
  code?: string;
  next?: string;
  secret?: string;
  uri?: string;
  recoveryCodes?: string[];
}

export default function Enroll({ ready }: { ready: boolean }) {
  const [state, dispatch] = useReducer(reducer, ready, init);

  /** Send one step; null, with the refusal shown, when it did not go through. */
  async function send(url: string, body?: unknown): Promise<Answer | null> {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<Answer & { options?: PublicKeyCredentialCreationOptionsJSON }>(
      url,
      'POST',
      body
    );
    if (sent.error || !sent.data) {
      dispatch({
        type: 'refused',
        error: sent.error ?? 'Could not save',
        over: sent.data?.code === 'attempt_over',
      });
      return null;
    }
    return sent.data;
  }

  async function startApp() {
    const begun = await send(ROUTE, { start: 'totp' });
    if (begun?.secret && begun.uri) {
      dispatch({ type: 'totpStarted', secret: begun.secret, uri: begun.uri });
    }
  }

  async function confirmApp() {
    const done = await send(ROUTE, confirmBody(state));
    if (done?.recoveryCodes) dispatch({ type: 'setUp', recoveryCodes: done.recoveryCodes });
  }

  async function makePasskey(device: PasskeyDevice) {
    dispatch({ type: 'sent' });
    const asked = await sendJsonFull<Answer & { options?: PublicKeyCredentialCreationOptionsJSON }>(
      '/api/auth/password/passkey-options',
      'POST',
      passkeyAsk(device)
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
      passkey = await startRegistration({ optionsJSON: asked.data.options });
    } catch {
      dispatch({ type: 'refused', error: 'No passkey was made.', over: false });
      return;
    }
    const done = await send(ROUTE, { passkey });
    if (done?.recoveryCodes) dispatch({ type: 'setUp', recoveryCodes: done.recoveryCodes });
  }

  async function finish() {
    const done = await send(ROUTE, { finish: true });
    if (done?.next) window.location.assign(done.next);
  }

  const error = state.error && (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {state.error}
    </p>
  );
  const again = state.over && (
    <a className={`${buttonClass('secondary', 'lg')} block text-center`} href="/sign-in">
      Sign in again
    </a>
  );

  if (state.step === 'totp') {
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (canConfirm(state)) void confirmApp();
        }}
      >
        <h1 className="text-xl font-semibold">Authenticator app</h1>
        <QrCode
          text={state.uri}
          label="Scan with your authenticator app"
          className="mx-auto h-44 w-44"
        />
        <div>
          <span className={labelClass}>Setup key</span>
          <div className={`${insetClass()} flex items-center gap-3 p-3`}>
            <code className="min-w-0 flex-1 break-all font-mono text-sm" data-testid="totp-secret">
              {secretToRead(state)}
            </code>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(state.secret);
                dispatch({ type: 'secretCopied' });
              }}
            >
              {state.copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <a
            className="mt-2 inline-block text-sm text-blue-700 underline dark:text-blue-400"
            href={state.uri}
          >
            Open in app
          </a>
        </div>
        <div>
          <label className={labelClass} htmlFor="enroll-code">
            Code
          </label>
          <Input
            id="enroll-code"
            className="w-full font-mono"
            autoComplete="one-time-code"
            inputMode="numeric"
            value={state.code}
            onChange={(event) => dispatch({ type: 'codeChanged', code: event.target.value })}
          />
        </div>
        {error}
        {again || (
          <div className="flex gap-2">
            <Button type="submit" size="lg" className="flex-1" disabled={!canConfirm(state)}>
              Confirm
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={state.busy}
              onClick={() => dispatch({ type: 'back' })}
            >
              Back
            </Button>
          </div>
        )}
      </form>
    );
  }

  if (state.step === 'codes' || state.step === 'ready') {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">
          {state.step === 'codes' ? 'Recovery codes' : 'Second step set up'}
        </h1>
        {state.step === 'codes' && (
          <>
            <ul
              className={`${insetClass()} grid grid-cols-2 gap-x-4 gap-y-1 p-3 font-mono text-sm`}
              data-testid="recovery-codes"
            >
              {state.recoveryCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void navigator.clipboard.writeText(codesText(state))}
              >
                Copy
              </Button>
              <a
                className={buttonClass('secondary', 'sm')}
                download="renkei-recovery-codes.txt"
                href={`data:text/plain;charset=utf-8,${encodeURIComponent(codesText(state))}`}
              >
                Download
              </a>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={state.kept}
                onChange={(event) => dispatch({ type: 'keptChanged', kept: event.target.checked })}
              />
              I saved these codes
            </label>
          </>
        )}
        {error}
        {again || (
          <Button
            size="lg"
            className="w-full"
            disabled={!canFinish(state)}
            onClick={() => void finish()}
          >
            Continue
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Set up a second step</h1>
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={!canChoose(state)} onClick={() => void makePasskey('here')}>
          Passkey
        </Button>
        <Button
          variant="secondary"
          size="lg"
          disabled={!canChoose(state)}
          onClick={() => void makePasskey('phone')}
        >
          Passkey on a phone
        </Button>
        <Button
          variant="secondary"
          size="lg"
          disabled={!canChoose(state)}
          onClick={() => void startApp()}
        >
          Authenticator app
        </Button>
      </div>
      {error}
      {again}
    </div>
  );
}
