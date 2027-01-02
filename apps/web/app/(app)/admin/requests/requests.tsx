'use client';

/**
 * Organization › Requests: each ask for more access for someone inside a
 * project or a space, and its three answers. The rules are
 * requests.model.ts's.
 */

import { useReducer } from 'react';
import { Badge, Button, Notice, Select, cardClass } from '@renkei/ui';
import Modal from '@/components/modal';
import { sendJson } from '@/lib/fetch-json';
import {
  canAnswer,
  canGiveRole,
  init,
  reducer,
  roleBody,
  rolesFor,
  type AnswerBody,
  type Request,
  type RoleChoice,
} from './requests.model';

export default function Requests(props: { requests: Request[]; roles: RoleChoice[] }) {
  const [state, dispatch] = useReducer(reducer, props, init);

  async function answer(id: string, body: AnswerBody | null) {
    if (!body) return;
    dispatch({ type: 'sent', id });
    const error = await sendJson(`/api/admin/requests/${id}`, 'POST', body);
    dispatch(error ? { type: 'failed', error } : { type: 'answered', id });
  }

  const { choosing } = state;
  const free = canAnswer(state);
  return (
    <>
      {state.error && !choosing && (
        <Notice tone="error" className="mb-3">
          {state.error}
        </Notice>
      )}
      {state.requests.length === 0 ? (
        <p className="text-sm text-gray-500">No open requests.</p>
      ) : (
        <ul className="space-y-2">
          {state.requests.map((request) => (
            <li
              key={request.id}
              className={`${cardClass()} flex flex-wrap items-center justify-between gap-3 text-sm`}
              data-testid={`access-request-${request.name}`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{request.name}</span>
                  <Badge tone={request.kind === 'project' ? 'indigo' : 'teal'}>
                    {request.resourceName}
                  </Badge>
                </div>
                <p className="mt-1 text-gray-600 dark:text-gray-400">{request.asks}</p>
                <p className="mt-1 truncate text-xs text-gray-500">
                  Asked by {request.requestedByName}
                  {request.note ? ` · ${request.note}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!free}
                  aria-label={`Allow for ${request.name}`}
                  onClick={() => void answer(request.id, { how: 'permissions' })}
                >
                  Allow
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!free}
                  aria-label={`Give ${request.name} a role`}
                  onClick={() => dispatch({ type: 'roleOpened', id: request.id })}
                >
                  Give a role
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={!free}
                  aria-label={`Decline for ${request.name}`}
                  onClick={() => void answer(request.id, { how: 'declined' })}
                >
                  Decline
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {choosing && (
        <Modal title="Give a role" onClose={() => dispatch({ type: 'roleClosed' })} size="sm">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Role
            <Select
              value={choosing.roleId}
              onChange={(event) => dispatch({ type: 'roleChosen', roleId: event.target.value })}
            >
              {rolesFor(state, choosing.id).map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </Select>
          </label>
          {state.error && (
            <Notice tone="error" className="mt-3">
              {state.error}
            </Notice>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => dispatch({ type: 'roleClosed' })}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!canGiveRole(state)}
              onClick={() => void answer(choosing.id, roleBody(state))}
            >
              Give role
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
