'use client';

import React, { useEffect, useReducer } from 'react';
import { base64ToBytes, sealToPublicKey } from '@renkei/crypto/browser';
import { asRecord, isString } from '@renkei/guards';
import { Button, Card, Notice } from '@renkei/ui';
import { loadUserKey } from '@/lib/keys/browser/device-store';
import { askedAtText } from '@/lib/keys/shared';
import {
  canAccept,
  canDeny,
  initialSignIn,
  signInReducer,
  type AskingMachine,
} from './sign-in.model';

async function answerOf(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  return asRecord(body);
}

function machineOf(body: Record<string, unknown>): AskingMachine | null {
  const { label, code, publicKey, createdAt } = body;
  if (!isString(label) || !isString(code) || !isString(publicKey) || !isString(createdAt)) {
    return null;
  }
  return { label, code, publicKey, askedAt: createdAt };
}

/**
 * Send the browser on to the machine's loopback port, where the command
 * is listening: that is how it hears the answer. Only ever a loopback
 * address — the server builds it, and this checks it.
 */
function backToTheMachine(redirect: unknown): void {
  if (isString(redirect) && redirect.startsWith('http://127.0.0.1:')) {
    window.location.assign(redirect);
  }
}

function stateOf(value: unknown): 'waiting' | 'accepted' | 'denied' | 'expired' {
  return value === 'waiting' || value === 'accepted' || value === 'denied' ? value : 'expired';
}

/**
 * A machine running `renkei login` asks to be signed in as the person
 * looking at this page. Accept seals their user key to the machine's
 * public key, here in the browser, and posts it; the server makes the
 * machine its session, and the browser is sent on to the machine's
 * loopback port with the grant it claims that session with. What may be pressed when is sign-in.model.ts.
 */
export default function CliSignIn({ signInId }: { signInId: string }): React.ReactNode {
  const [state, dispatch] = useReducer(signInReducer, initialSignIn);
  const path = `/api/cli/sign-ins/${signInId}`;

  useEffect(() => {
    let current = true;
    void (async () => {
      const [response, userKey] = await Promise.all([
        fetch(path).catch(() => null),
        loadUserKey().catch(() => null),
      ]);
      if (!current) return;
      const body = response?.ok ? await answerOf(response) : {};
      const machine = machineOf(body);
      if (!machine) return dispatch({ type: 'missing' });
      dispatch({ type: 'loaded', state: stateOf(body.state), machine, holdsKey: userKey !== null });
    })();
    return () => {
      current = false;
    };
  }, [path]);

  const accept = async () => {
    if (!state.machine) return;
    dispatch({ type: 'accept-pressed' });
    const userKey = await loadUserKey().catch(() => null);
    const machineKey = base64ToBytes(state.machine.publicKey);
    if (!userKey || !machineKey) {
      return dispatch({
        type: 'refused',
        error: 'This browser could not read your key; nothing was sent.',
        gone: false,
      });
    }
    const sealedKey = await sealToPublicKey(machineKey, userKey);
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sealedKey }),
    }).catch(() => null);
    const body = response ? await answerOf(response) : {};
    if (response?.ok) {
      dispatch({ type: 'accepted', code: isString(body.code) ? body.code : null });
      return backToTheMachine(body.redirect);
    }
    dispatch({
      type: 'refused',
      error: isString(body.error) ? body.error : 'The server could not be reached.',
      gone: response?.status === 404,
    });
  };

  const deny = () => {
    dispatch({ type: 'deny-pressed' });
    void fetch(path, { method: 'DELETE' })
      .then(answerOf)
      .then((body) => backToTheMachine(body.redirect))
      .catch(() => null);
  };

  const { machine } = state;
  return (
    <div className="mx-auto max-w-xl" data-testid="cli-sign-in">
      <Card title="Sign in the Renkei CLI" padding="lg">
        {state.phase === 'loading' && <p className="text-sm text-gray-500">Looking…</p>}

        {state.phase === 'gone' && (
          <Notice tone="warning">
            This sign-in has expired or was already answered. Run <code>renkei login</code> again on
            the machine.
          </Notice>
        )}

        {machine && state.phase !== 'gone' && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-gray-500 dark:text-gray-400">Machine</dt>
            <dd className="font-medium" data-testid="cli-sign-in-machine">
              {machine.label}
            </dd>
            <dt className="text-gray-500 dark:text-gray-400">Code</dt>
            <dd className="font-mono" data-testid="cli-sign-in-code">
              {machine.code}
            </dd>
            <dt className="text-gray-500 dark:text-gray-400">Asked</dt>
            <dd>{askedAtText(machine.askedAt)}</dd>
          </dl>
        )}

        {(state.phase === 'waiting' || state.phase === 'accepting') && (
          <>
            <p className="mt-4 text-sm">
              Accepting signs that machine in <strong>as you</strong>: Renkei on it can use your
              chats, connectors and encryption key, and can read, change and run things in the
              folder you start it in. Accept only if you ran <code>renkei login</code> yourself just
              now and your terminal shows the same code.
            </p>
            {!state.holdsKey && (
              <Notice tone="warning" className="mt-4">
                This browser does not hold your encryption key, so it cannot hand it to the machine.
                Open this page in a browser where Renkei is set up, or connect your key under
                Preferences first.
              </Notice>
            )}
            {state.error && (
              <Notice tone="error" className="mt-4">
                {state.error}
              </Notice>
            )}
            <div className="mt-6 flex gap-3">
              <Button onClick={() => void accept()} disabled={!canAccept(state)}>
                Accept
              </Button>
              <Button variant="secondary" onClick={deny} disabled={!canDeny(state)}>
                Deny
              </Button>
            </div>
          </>
        )}

        {state.phase === 'accepted' && state.code && (
          <div className="mt-4">
            <p className="text-sm">
              Accepted. Type this code into the terminal where <code>renkei login</code> is waiting:
            </p>
            <p
              className="my-3 font-mono text-2xl tracking-widest"
              data-testid="cli-sign-in-typed-code"
            >
              {state.code}
            </p>
            <Notice tone="warning">
              Type it only into the terminal you started. Read out or sent to somebody else, it
              signs them in as you.
            </Notice>
          </div>
        )}
        {state.phase === 'accepted' && !state.code && (
          <Notice tone="success" className="mt-4">
            Accepted. Sending you back to the machine… If nothing happens, the browser could not
            reach it: the command must be running on this computer.
          </Notice>
        )}
        {state.phase === 'denied' && (
          <Notice tone="info" className="mt-4">
            Denied. The machine was not signed in.
          </Notice>
        )}
      </Card>
    </div>
  );
}
