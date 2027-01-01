'use client';

/**
 * Choosing a password from an invite. The address is the invite's. The
 * rules are set-password.model.ts's.
 */

import { useReducer } from 'react';
import { Button, Input, labelClass } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import { canSubmit, init, problem, reducer, requestBody } from './set-password.model';

export default function SetPassword({ token, email }: { token: string; email: string }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const wrong = problem(state, email);

  async function save() {
    dispatch({ type: 'sent' });
    const sent = await sendJsonFull<{ next?: string }>(
      '/api/auth/password/register',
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
        if (canSubmit(state, email)) void save();
      }}
    >
      {/* Lets a password manager file the new password under the address. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div>
        <label className={labelClass} htmlFor="set-name">
          Name
        </label>
        <Input
          id="set-name"
          className="w-full"
          autoComplete="name"
          value={state.name}
          onChange={(event) => dispatch({ type: 'nameChanged', name: event.target.value })}
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="set-password">
          Password
        </label>
        <Input
          id="set-password"
          type="password"
          className="w-full"
          autoComplete="new-password"
          value={state.password}
          onChange={(event) => dispatch({ type: 'passwordChanged', password: event.target.value })}
        />
      </div>
      <div>
        <label className={labelClass} htmlFor="set-password-again">
          Password again
        </label>
        <Input
          id="set-password-again"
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
      <Button type="submit" size="lg" className="w-full" disabled={!canSubmit(state, email)}>
        Continue
      </Button>
    </form>
  );
}
