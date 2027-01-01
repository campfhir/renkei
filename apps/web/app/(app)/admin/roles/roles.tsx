'use client';

import { useReducer } from 'react';
import { Badge, Button, cardClass, Input, Notice } from '@renkei/ui';
import Modal from '@/components/modal';
import { reportFetchFailure } from '@/lib/fetch-json';
import { PERMISSIONS } from '@/lib/permissions';
import {
  canRemove,
  canSave,
  holdsEverything,
  init,
  reducer,
  requestBody,
  type ListedRole,
  type RoleDraft,
  type RolesAction,
} from './roles.model';

const GROUPS = [...new Set(PERMISSIONS.map((permission) => permission.group))];
const LABEL_OF = new Map<string, string>(PERMISSIONS.map(({ id, label }) => [id, label]));

/** What a role holds, in a line: the names of its permissions, or that it holds them all. */
function held(role: ListedRole): string {
  if (holdsEverything(role)) return 'Everything';
  if (role.permissions.length === 0) return 'Nothing';
  return PERMISSIONS.filter(({ id }) => role.permissions.includes(id))
    .map(({ label }) => label)
    .join(', ');
}

async function errorOf(response: Response): Promise<string> {
  const data: { error?: unknown } = await response.json().catch(() => ({}));
  return typeof data.error === 'string' ? data.error : 'Could not save';
}

/**
 * Organization › Roles: each role with what it holds and how many people
 * have it, and the dialog one is made or changed in. The rules are
 * roles.model.ts's.
 */
export default function Roles({ initial }: { initial: ListedRole[] }) {
  const [state, dispatch] = useReducer(reducer, initial, init);

  async function send(method: 'POST' | 'PUT' | 'DELETE', draft: RoleDraft) {
    const url = draft.id ? `/api/admin/roles/${draft.id}` : '/api/admin/roles';
    dispatch({ type: 'sent' });
    try {
      const response = await fetch(url, {
        method,
        ...(method === 'DELETE'
          ? {}
          : {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(requestBody(draft)),
            }),
      });
      if (!response.ok) {
        const error = await errorOf(response);
        reportFetchFailure(method, url, response.status, error);
        dispatch({ type: 'failed', error });
        return;
      }
      if (method === 'DELETE' && draft.id) {
        dispatch({ type: 'removed', id: draft.id });
        return;
      }
      const data: { role: Omit<ListedRole, 'holders'> } = await response.json();
      dispatch({ type: 'saved', role: data.role });
    } catch (error) {
      reportFetchFailure(method, url, 0, 'Could not reach the server', error);
      dispatch({ type: 'failed', error: 'Could not reach the server' });
    }
  }

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold">Roles</h1>
        <Button variant="primary" onClick={() => dispatch({ type: 'newOpened' })}>
          New role
        </Button>
      </div>
      <ul className="space-y-2">
        {state.roles.map((role) => (
          <li
            key={role.id}
            className={`${cardClass()} flex items-center justify-between gap-3 text-sm`}
            data-testid={`role-${role.name}`}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{role.name}</span>
                {role.builtin && <Badge tone="neutral">Built in</Badge>}
                <span className="text-xs text-gray-500">
                  {role.holders} {role.holders === 1 ? 'person' : 'people'}
                </span>
              </div>
              <p className="mt-1 text-gray-600 dark:text-gray-400">{held(role)}</p>
            </div>
            {!holdsEverything(role) && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => dispatch({ type: 'opened', id: role.id })}
              >
                Edit
              </Button>
            )}
          </li>
        ))}
      </ul>
      {state.draft && (
        <RoleDialog
          draft={state.draft}
          savable={canSave(state)}
          removable={canRemove(state)}
          dispatch={dispatch}
          onSave={(draft) => void send(draft.id ? 'PUT' : 'POST', draft)}
          onRemove={(draft) => void send('DELETE', draft)}
        />
      )}
    </>
  );
}

function RoleDialog({
  draft,
  savable,
  removable,
  dispatch,
  onSave,
  onRemove,
}: {
  draft: RoleDraft;
  savable: boolean;
  removable: boolean;
  dispatch: (action: RolesAction) => void;
  onSave: (draft: RoleDraft) => void;
  onRemove: (draft: RoleDraft) => void;
}) {
  return (
    <Modal title={draft.id ? 'Edit role' : 'New role'} onClose={() => dispatch({ type: 'closed' })}>
      <label className="flex flex-col gap-1 text-sm font-medium">
        Name
        <Input
          value={draft.name}
          maxLength={60}
          autoFocus
          onChange={(event) => dispatch({ type: 'nameChanged', name: event.target.value })}
        />
      </label>
      {GROUPS.map((group) => (
        <fieldset key={group} className="mt-4">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
            {group}
          </legend>
          {PERMISSIONS.filter((permission) => permission.group === group).map(({ id }) => (
            <label key={id} className="flex items-center gap-2 py-1 text-sm">
              <input
                type="checkbox"
                checked={draft.permissions.includes(id)}
                onChange={(event) =>
                  dispatch({ type: 'ticked', permission: id, on: event.target.checked })
                }
              />
              {LABEL_OF.get(id)}
            </label>
          ))}
        </fieldset>
      ))}
      {draft.error && (
        <Notice tone="error" className="mt-3">
          {draft.error}
        </Notice>
      )}
      <div className="mt-4 flex items-center justify-between gap-2">
        <span>
          {removable && (
            <Button variant="danger" onClick={() => onRemove(draft)}>
              Remove
            </Button>
          )}
        </span>
        <span className="flex gap-2">
          <Button variant="secondary" onClick={() => dispatch({ type: 'closed' })}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!savable} onClick={() => onSave(draft)}>
            Save
          </Button>
        </span>
      </div>
    </Modal>
  );
}
