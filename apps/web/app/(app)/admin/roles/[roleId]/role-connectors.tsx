'use client';

import { useReducer } from 'react';
import { Badge, cardClass, Notice } from '@renkei/ui';
import { sendJsonFull } from '@/lib/fetch-json';
import {
  init,
  offerLabel,
  offerOf,
  reducer,
  ticked,
  tickRequest,
  type ListedConnector,
} from './role-connectors.model';

/**
 * A role's connectors: a tick names the role for a connector, saved as
 * it is made. The rules are role-connectors.model.ts's; what the tick
 * does to who is offered the connector is lib/connectors/audience.ts's.
 */
export default function RoleConnectors({
  roleId,
  connectors,
}: {
  roleId: string;
  connectors: ListedConnector[];
}) {
  const [state, dispatch] = useReducer(reducer, { roleId, connectors }, init);

  async function press(connector: ListedConnector) {
    const request = tickRequest(state, connector);
    dispatch({ type: 'sent', capabilityKey: connector.capabilityKey });
    const answer = await sendJsonFull<{ roleIds?: string[] }>(request.url, 'PUT', request.body);
    if (answer.error !== null || !answer.data?.roleIds) {
      dispatch({ type: 'failed', error: answer.error ?? 'Could not save' });
      return;
    }
    dispatch({
      type: 'saved',
      capabilityKey: connector.capabilityKey,
      roleIds: answer.data.roleIds,
    });
  }

  return (
    <section aria-labelledby="role-connectors" className={cardClass()}>
      <h2 id="role-connectors" className="mb-2 font-semibold">
        Connectors
      </h2>
      {state.error && (
        <Notice tone="error" className="mb-2">
          {state.error}
        </Notice>
      )}
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {state.connectors.map((connector) => (
          <li key={connector.capabilityKey}>
            <label className="flex items-center gap-2 py-1 text-sm">
              <input
                type="checkbox"
                checked={ticked(state, connector)}
                disabled={state.sending !== null}
                onChange={() => void press(connector)}
              />
              <span className="min-w-0 flex-1 truncate">{connector.label}</span>
              <Badge tone={offerOf(connector, roleId) === 'everyone' ? 'neutral' : 'amber'}>
                {offerLabel(connector, roleId)}
              </Badge>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
