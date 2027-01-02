'use client';

/**
 * The organization's sign-in providers, on Organization › Sign-in: its own
 * first, which the page draws, then a row each for Microsoft, Google and
 * GitHub, holding the organization's registration with it and a switch, and
 * last a switch for passwords Renkei keeps itself. The rules are
 * sign-in-providers.model.ts's.
 */

import { useReducer, type ReactNode } from 'react';
import { Button, fieldClass, insetClass, labelClass, Switch } from '@renkei/ui';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { reportFetchFailure } from '@/lib/fetch-json';
import { isSignInProvider } from '@/lib/sign-in/providers';
import {
  canSave,
  init,
  reducer,
  saveBody,
  type ListedProvider,
  type ProviderRow,
} from './sign-in-providers.model';
import PasswordSwitch from './password-switch';

const ROUTE = '/api/admin/sign-in-providers';
const inputClass = fieldClass('sm');

async function errorOf(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null && 'error' in body
    ? String(body.error)
    : fallback;
}

export default function SignInProviders({
  initial,
  organization,
  password,
}: {
  initial: ListedProvider[];
  /** Whether people may sign in with a password Renkei keeps. */
  password: boolean;
  /** The organization's own provider, drawn by the page as the list's first row. */
  organization: ReactNode;
}) {
  const [rows, dispatch] = useReducer(reducer, initial, init);

  async function save(row: ProviderRow) {
    dispatch({ type: 'sent', provider: row.provider });
    try {
      const response = await fetch(ROUTE, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saveBody(row)),
      });
      if (!response.ok) {
        const error = await errorOf(response, 'Could not save');
        reportFetchFailure('PUT', ROUTE, response.status, error);
        dispatch({ type: 'failed', provider: row.provider, error });
        return;
      }
      dispatch({ type: 'saved', provider: row.provider });
    } catch (error) {
      reportFetchFailure('PUT', ROUTE, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', provider: row.provider, error: 'Could not reach the server.' });
    }
  }

  async function remove(row: ProviderRow) {
    dispatch({ type: 'sent', provider: row.provider });
    try {
      const response = await fetch(`${ROUTE}?provider=${row.provider}`, { method: 'DELETE' });
      if (!response.ok) {
        const error = await errorOf(response, 'Could not remove');
        reportFetchFailure('DELETE', ROUTE, response.status, error);
        dispatch({ type: 'failed', provider: row.provider, error });
        return;
      }
      dispatch({ type: 'removed', provider: row.provider });
    } catch (error) {
      reportFetchFailure('DELETE', ROUTE, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', provider: row.provider, error: 'Could not reach the server.' });
    }
  }

  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">
        Sign-in providers
      </h2>
      <ul className="space-y-3">
        <li className={`${insetClass()} p-3`} data-testid="sign-in-provider-organization">
          {organization}
        </li>
        {rows.map((row) => (
          <li
            key={row.provider}
            className={`${insetClass()} p-3`}
            data-testid={`sign-in-provider-${row.provider}`}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save(row);
              }}
              className="space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 font-medium">
                  {isSignInProvider(row.provider) && <SignInProviderIcon provider={row.provider} />}
                  {row.label}
                </span>
                <Switch
                  label={`Sign in with ${row.label}`}
                  checked={row.enabled}
                  disabled={row.busy}
                  onChange={(enabled) =>
                    dispatch({ type: 'switched', provider: row.provider, enabled })
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelClass} htmlFor={`${row.provider}-client-id`}>
                    Client ID
                  </label>
                  <input
                    id={`${row.provider}-client-id`}
                    className={inputClass}
                    value={row.clientId}
                    autoComplete="off"
                    onChange={(event) =>
                      dispatch({
                        type: 'clientIdChanged',
                        provider: row.provider,
                        clientId: event.target.value,
                      })
                    }
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor={`${row.provider}-client-secret`}>
                    Client secret
                  </label>
                  <input
                    id={`${row.provider}-client-secret`}
                    type="password"
                    className={inputClass}
                    value={row.clientSecret}
                    autoComplete="new-password"
                    placeholder={row.registered ? 'Saved' : ''}
                    onChange={(event) =>
                      dispatch({
                        type: 'clientSecretChanged',
                        provider: row.provider,
                        clientSecret: event.target.value,
                      })
                    }
                  />
                </div>
              </div>
              <div>
                <span className={labelClass}>Redirect URL</span>
                <code className="block break-all text-xs text-gray-600 dark:text-gray-400">
                  {row.callbackUrl}
                </code>
              </div>
              <div className="flex items-center gap-3">
                <Button type="submit" variant="secondary" size="sm" disabled={!canSave(row)}>
                  {row.busy ? 'Saving…' : 'Save'}
                </Button>
                {row.registered && (
                  <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    disabled={row.busy}
                    onClick={() => void remove(row)}
                  >
                    Remove
                  </Button>
                )}
                {row.error && (
                  <span role="alert" className="text-sm text-red-700 dark:text-red-400">
                    {row.error}
                  </span>
                )}
              </div>
            </form>
          </li>
        ))}
        <li className={`${insetClass()} p-3`} data-testid="sign-in-provider-password">
          <PasswordSwitch initial={password} />
        </li>
      </ul>
    </div>
  );
}
