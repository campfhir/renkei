'use client';

/**
 * Password sign-in's row among the sign-in providers: a switch, with
 * nothing to register. The rules are password-switch.model.ts's.
 */

import { useReducer } from 'react';
import { Switch } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { sendJson } from '@/lib/fetch-json';
import { init, reducer, saveBody } from './password-switch.model';

export default function PasswordSwitch({ initial }: { initial: boolean }) {
  const [state, dispatch] = useReducer(reducer, initial, init);

  async function save(enabled: boolean) {
    dispatch({ type: 'switched', enabled });
    const error = await sendJson('/api/admin/sign-in-providers', 'PUT', saveBody(enabled));
    dispatch(error ? { type: 'failed', error } : { type: 'saved' });
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-medium">
          <Icon path={ICONS.lock} className="h-5 w-5" />
          Password
        </span>
        <Switch
          label="Sign in with a password"
          checked={state.enabled}
          disabled={state.busy}
          onChange={(enabled) => void save(enabled)}
        />
      </div>
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      )}
    </>
  );
}
