'use client';

/**
 * Who a connector is for: everyone, or only the people who hold one of
 * the roles named. The same list is set from a role's own page, one
 * connector at a time (admin/roles/[roleId]).
 *
 * Restricting is enforced in the capability projection, not on this page:
 * a person outside the audience loses the connector's tools on their next
 * request, connected or not, and the card leaves their connectors page.
 */

import Link from 'next/link';
import { useReducer } from 'react';
import { badgeClass, cardClass, MultiSelect } from '@renkei/ui';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  audienceReducer,
  failedSave,
  initialAudience,
  rolesWithAccess,
  saveBody,
  savedNotice,
  savesOnChoose,
  type AudienceMode,
  type AudienceRole,
} from './audience-control.model';

export default function AudienceControl({
  capabilityKey,
  label,
  initialValues,
  roles,
}: {
  capabilityKey: string;
  label: string;
  /** The ids of the roles it is for now; none is everyone. */
  initialValues: string[];
  /** Every role there is. */
  roles: AudienceRole[];
}) {
  const [state, dispatch] = useReducer(audienceReducer, initialValues, initialAudience);
  const { mode, values, busy, notice, error } = state;
  const url = `/api/admin/connector-audience/${capabilityKey}`;

  async function save(next: string[]) {
    dispatch({ type: 'saving' });
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saveBody(next)),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = failedSave(body);
        reportFetchFailure('PUT', url, response.status, message);
        dispatch({ type: 'save-failed', error: message });
        return;
      }
      dispatch({ type: 'saved', notice: savedNotice(next, label) });
    } catch (error) {
      reportFetchFailure('PUT', url, 0, 'Could not reach the server', error);
      dispatch({ type: 'save-failed', error: 'Could not reach the server.' });
    }
  }

  function choose(next: AudienceMode) {
    const saves = savesOnChoose(state, next);
    dispatch({ type: 'choose', mode: next });
    if (saves) void save(saves);
  }

  const audienceAnchor = useCoachAnchor('admin-connector-audience');

  return (
    <section {...audienceAnchor} className={cardClass()} aria-label={`Who ${label} is for`}>
      <h2 className="font-semibold">Who {label} is for</h2>
      <fieldset className="mt-3 space-y-2">
        <legend className="sr-only">Audience</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name={`audience-${capabilityKey}`}
            checked={mode === 'everyone'}
            disabled={busy}
            onChange={() => choose('everyone')}
          />
          Everyone
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name={`audience-${capabilityKey}`}
            checked={mode === 'roles'}
            disabled={busy}
            onChange={() => choose('roles')}
          />
          Only these roles
        </label>
      </fieldset>
      {mode === 'roles' && (
        <MultiSelect
          className="mt-3"
          label="Roles"
          options={roles.map(({ id, name }) => ({ id, label: name }))}
          chosen={values}
          onChange={(next) => {
            dispatch({ type: 'values', values: next });
            void save(next);
          }}
          placeholder="Choose a role"
          addHint="Add a role"
        />
      )}
      <div className="mt-4">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
          Roles with access
        </h3>
        <ul className="flex flex-wrap gap-1.5" aria-label={`Roles with access to ${label}`}>
          {rolesWithAccess(values, roles).map((role) => (
            <li key={role.id}>
              <Link href={`/admin/roles/${role.id}`} className={badgeClass('blue')}>
                {role.name}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {notice && <p className="mt-3 text-sm text-green-700 dark:text-green-400">{notice}</p>}
      {error && <p className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
    </section>
  );
}
