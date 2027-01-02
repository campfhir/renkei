'use client';

/**
 * The claim that carries a person's groups, editable in place. Nothing
 * here touches the client secret or the issuer; those were set when the
 * organization was created. Roles are given in Renkei (Organization ›
 * Roles), not read from the provider.
 */

import { useState, type FormEvent } from 'react';
import { reportFetchFailure } from '@/lib/fetch-json';
import { buttonClass, fieldClass, hintClass, labelClass } from '@renkei/ui';

export interface IdentityClaimsValues {
  groupsClaim: string;
}

const inputClass = fieldClass('sm');
export default function IdentityForm({
  initial,
  observedGroups,
}: {
  initial: IdentityClaimsValues;
  /** How many distinct group values sign-ins have recorded so far. */
  observedGroups: number;
}) {
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function update<K extends keyof IdentityClaimsValues>(key: K, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const response = await fetch(`/api/admin/oidc-claims`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          typeof body === 'object' && body !== null && 'error' in body
            ? String(body.error)
            : 'Could not save';
        reportFetchFailure('PUT', '/api/admin/oidc-claims', response.status, message);
        setError(message);
        return;
      }
      setNotice('Saved. Applies at each person’s next sign-in.');
    } catch (error) {
      reportFetchFailure('PUT', '/api/admin/oidc-claims', 0, 'Could not reach the server', error);
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-3 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor="groupsClaim">
            Groups claim
          </label>
          <input
            id="groupsClaim"
            className={inputClass}
            value={values.groupsClaim}
            onChange={(event) => update('groupsClaim', event.target.value)}
            placeholder="groups"
          />
          <p className={hintClass}>
            Recorded at sign-in for connector audiences. {observedGroups} distinct value
            {observedGroups === 1 ? '' : 's'} seen so far. Leave it empty and nobody is in any
            group, so a connector restricted to an audience is open to nobody. Entra omits the claim
            for people in more than ~200 groups; they then count as in no group.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className={`${buttonClass('secondary')} bg-white dark:bg-gray-900`}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {notice && <span className="text-sm text-green-700 dark:text-green-400">{notice}</span>}
        {error && <span className="text-sm text-red-700 dark:text-red-400">{error}</span>}
      </div>
    </form>
  );
}
