'use client';

import { useReducer, useState } from 'react';
import { Badge, Button, buttonClass, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import { reportFetchFailure } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import PermissionChecklist from '@/components/permission-checklist';
import { PERMISSION_CHECKLIST } from '@/lib/permissions';
import {
  canSave,
  fromRoles,
  holds,
  holdsEverything,
  init,
  reducer,
  requestBody,
  type PersonRoles as Held,
  type RoleChoice,
} from './person-roles.model';

const LABEL_OF = new Map(
  PERMISSION_CHECKLIST.flatMap((group) =>
    group.permissions.map(({ id, label }): [string, string] => [id, `${group.group}: ${label}`])
  )
);

/**
 * A person's access on the Access page: the roles they hold and the
 * permissions given to them alone, as badges, and a dialog where an
 * administrator ticks both. The rules are person-roles.model.ts's.
 */
export default function PersonRoles({
  subject,
  displayName,
  roles,
  held,
  editable,
}: {
  subject: string;
  displayName: string;
  /** Every role there is, in the order Organization › Roles lists them. */
  roles: RoleChoice[];
  held: Held;
  /** Not one's own, which another administrator gives. */
  editable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const theirs = roles.filter((role) => held.given.includes(role.id));
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      {theirs.map((role) => (
        <Badge key={role.id} tone="blue">
          {role.name}
        </Badge>
      ))}
      {held.permissions.map((id) => (
        <Badge key={id} tone="teal">
          {LABEL_OF.get(id) ?? id}
        </Badge>
      ))}
      {held.external && <Badge tone="neutral">External</Badge>}
      {editable && (
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          onClick={() => setOpen(true)}
          data-testid={`person-roles-${subject}`}
        >
          Change
        </button>
      )}
      {open && (
        <RolesDialog
          subject={subject}
          displayName={displayName}
          roles={roles}
          held={held}
          onClose={() => setOpen(false)}
        />
      )}
    </span>
  );
}

function RolesDialog({
  subject,
  displayName,
  roles,
  held,
  onClose,
}: {
  subject: string;
  displayName: string;
  roles: RoleChoice[];
  held: Held;
  onClose: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, held, init);
  const { refresh } = useRefresh();

  async function save() {
    const url = `/api/admin/access/${encodeURIComponent(subject)}`;
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(state, roles)),
      });
      if (!response.ok) {
        const data: { error?: unknown } = await response.json().catch(() => ({}));
        const error = typeof data.error === 'string' ? data.error : 'Could not save';
        reportFetchFailure('PUT', url, response.status, error);
        dispatch({ type: 'failed', error });
        return;
      }
      refresh();
      onClose();
    } catch (error) {
      reportFetchFailure('PUT', url, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', error: 'Could not reach the server' });
    }
  }

  return (
    <Modal title="Access" subtitle={displayName} onClose={onClose} size="lg">
      <h3 className="mb-1 text-sm font-semibold">Roles</h3>
      <div className="grid sm:grid-cols-2">
        {roles.map((role) => (
          <label key={role.id} className="flex items-center gap-2 py-1 text-sm">
            <input
              type="checkbox"
              checked={holds(state, role.id)}
              onChange={(event) =>
                dispatch({ type: 'ticked', roleId: role.id, on: event.target.checked })
              }
            />
            {role.name}
          </label>
        ))}
      </div>
      {!holdsEverything(state, roles) && (
        <div className="mt-3 border-t border-gray-200 pt-3 dark:border-gray-800">
          <h3 className="mb-2 text-sm font-semibold">Permissions</h3>
          <PermissionChecklist
            groups={PERMISSION_CHECKLIST}
            picked={state.permissions}
            given={fromRoles(state, roles)}
            onChange={(permissions) => dispatch({ type: 'permissionsPicked', permissions })}
          />
        </div>
      )}
      <label className="mt-3 flex items-center gap-2 border-t border-gray-200 pt-3 text-sm dark:border-gray-800">
        <input
          type="checkbox"
          checked={state.external}
          onChange={(event) => dispatch({ type: 'externalTicked', on: event.target.checked })}
        />
        External
      </label>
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
