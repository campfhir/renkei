'use client';

/** Choosing a new password from a reset link. The rules are reset-password.model.ts's. */

import { useReducer } from 'react';
import { Button, Input, labelClass } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import { canSubmit, init, problem, reducer, requestBody } from './reset-password.model';

export default function ResetPassword({ token, username }: { token: string; username: string }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const wrong = problem(state, username);

  async function save() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ next?: string }>(
      '/api/auth/password/reset',
      'POST',
      requestBody(state, token)
    );
    if (sent.error || !sent.data?.next) {
      dispatch({ type: 'refused', error: sent.error ?? 'Could not save' });
      return;
    }
    window.location.assign(sent.data.next);
  }

  return (
    <form
      className="space-y-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit(state, username)) void save();
      }}
    >
      {/* Lets a password manager file the new password under the username. */}
      <input type="text" autoComplete="username" value={username} readOnly hidden />
      <div>
        <label className={labelClass} htmlFor="reset-password">
          New password
        </label>
        <Input
          id="reset-password"
          type="password"
          className="w-full"
          autoComplete="new-password"
          value={state.password}
          onChange={(event) => dispatch({ type: 'passwordChanged', password: event.target.value })}
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="reset-password-again">
          New password again
        </label>
        <Input
          id="reset-password-again"
          type="password"
          className="w-full"
          autoComplete="new-password"
          value={state.again}
          onChange={(event) => dispatch({ type: 'againChanged', again: event.target.value })}
        />
      </div>
      {wrong && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {wrong}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={!canSubmit(state, username)}>
        Save
      </Button>
    </form>
  );
}
