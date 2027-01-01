'use client';

import { useReducer, useState } from 'react';
import { Badge, Button, buttonClass, Notice, Switch } from '@renkei/ui';
import Modal from '@/components/modal';
import { AREA_LABELS, GIVEN_AREAS, isArea } from '@/lib/areas';
import { reportFetchFailure } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  canSave,
  hasRole,
  init,
  reducer,
  requestBody,
  roleLocked,
  type GivenAccess,
} from './person-access.model';

/** The roles there are to give, by the names people call them. */
const ROLES = [
  { role: 'renkei-user', label: 'User' },
  { role: 'renkei-operator', label: 'Administrator' },
];

const ROW = 'flex items-center justify-between gap-3 py-1.5';

/**
 * A person's roles and areas on the Access page: what they have, as
 * badges, and a dialog where an administrator gives or takes them. The
 * rules are person-access.model.ts's.
 */
export default function PersonAccess({
  subject,
  displayName,
  access,
  editable,
}: {
  subject: string;
  displayName: string;
  access: GivenAccess;
  /** Not one's own, which another administrator gives. */
  editable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const isAdministrator = [...access.roles, ...access.idpRoles].includes('renkei-operator');
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      {isAdministrator && <Badge tone="blue">Administrator</Badge>}
      {access.areas !== null && (
        <Badge tone="neutral">
          {access.areas.length === 0
            ? 'No areas'
            : access.areas.map((area) => (isArea(area) ? AREA_LABELS[area] : area)).join(', ')}
        </Badge>
      )}
      {editable && (
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          onClick={() => setOpen(true)}
          data-testid={`person-access-${subject}`}
        >
          Roles
        </button>
      )}
      {open && (
        <AccessDialog
          subject={subject}
          displayName={displayName}
          access={access}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function AccessDialog({
  subject,
  displayName,
  access,
  onClose,
}: {
  subject: string;
  displayName: string;
  access: GivenAccess;
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, access, init);
  const { refresh } = useRefresh();

  async function save() {
    const url = `/api/admin/access/${encodeURIComponent(subject)}`;
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(state)),
      });
      if (!response.ok) {
        const data: { error?: unknown } = await response.json().catch(() => ({}));
        const error = typeof data.error === 'string' ? data.error : 'Could not save';
        reportFetchFailure('PUT', url, response.status, error);
        dispatch({ type: 'failed', error });
        return;
      }
      dispatch({ type: 'saved' });
      refresh();
      onClose();
    } catch (error) {
      reportFetchFailure('PUT', url, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', error: 'Could not reach the server' });
    }
  }

  return (
    <Modal title="Roles" subtitle={displayName} onClose={onClose} size="sm">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Roles</h3>
      {ROLES.map(({ role, label }) => (
        <div key={role} className={ROW}>
          <span className="flex items-center gap-2 text-sm">
            {label}
            {roleLocked(state, role) && <Badge tone="neutral">Identity provider</Badge>}
          </span>
          <Switch
            checked={hasRole(state, role)}
            label={label}
            disabled={roleLocked(state, role)}
            onChange={(on) => dispatch({ type: 'roleSwitched', role, on })}
          />
        </div>
      ))}

      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-gray-500">Areas</h3>
      <div className={ROW}>
        <span className="text-sm">Everything</span>
        <Switch
          checked={state.everywhere}
          label="Everything"
          onChange={(on) => dispatch({ type: 'everywhereSwitched', on })}
        />
      </div>
      {!state.everywhere &&
        GIVEN_AREAS.map((area) => (
          <div key={area} className={ROW}>
            <span className="text-sm">{AREA_LABELS[area]}</span>
            <Switch
              checked={state.areas.includes(area)}
              label={AREA_LABELS[area]}
              onChange={(on) => dispatch({ type: 'areaSwitched', area, on })}
            />
          </div>
        ))}

      {state.error && (
        <Notice tone="error" className="mt-3">
          {state.error}
        </Notice>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!canSave(state)} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
