'use client';

/**
 * Signing in with a username and a password, on the sign-in page. A
 * right pair goes on to the second step. The rules are
 * password-form.model.ts's.
 */

import { useReducer } from 'react';
import { Button, Input, labelClass } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import { canSubmit, init, reducer, requestBody } from './password-form.model';

export default function PasswordForm({ redirect }: { redirect: string | undefined }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);

  async function signIn() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ next?: string }>(
      '/api/auth/password',
      'POST',
      requestBody(state, redirect)
    );
    if (sent.error || !sent.data?.next) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not sign in' });
      return;
    }
    window.location.assign(sent.data.next);
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit(state)) void signIn();
      }}
    >
      <div>
        <label className={labelClass} htmlFor="sign-in-username">
          Username
        </label>
        <Input
          id="sign-in-username"
          type="text"
          className="w-full"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={state.username}
          onChange={(event) => dispatch({ type: 'usernameChanged', username: event.target.value })}
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="sign-in-password">
          Password
        </label>
        <Input
          id="sign-in-password"
          type="password"
          className="w-full"
          autoComplete="current-password"
          value={state.password}
          onChange={(event) => dispatch({ type: 'passwordChanged', password: event.target.value })}
        />
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
      <Button
        type="submit"
        variant="secondary"
        size="lg"
        className="w-full"
        disabled={!canSubmit(state)}
      >
        Sign in
      </Button>
    </form>
  );
}
