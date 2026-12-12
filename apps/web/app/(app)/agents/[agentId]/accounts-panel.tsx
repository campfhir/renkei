'use client';

/**
 * "Servers, orgs and accounts" on a bot's "What it may do" tab: a box for
 * each server, org or account of a connector its owner can reach more
 * than one of. Unticking one keeps the bot away from it; each tick saves
 * at once. Drawn only when there is a choice to make. What a tick does,
 * what is sent and what a refused save leaves behind are
 * accounts.model.ts.
 */

import { useReducer } from 'react';
import { cardClass } from '@renkei/ui';
import { saveRefusal } from '@/lib/agents/save-refusal';
import type { StoredAgent } from '@/lib/agents/store';
import { sendJsonFull } from '@/lib/fetch-json';
import { useRefresh } from '@/lib/use-refresh';
import {
  accountChoices,
  errorLine,
  init,
  reducer,
  requestBody,
  type AccountsAction,
  type Instance,
} from './accounts.model';

export default function AccountsPanel({
  agent,
  catalog,
  instances,
  canEdit,
}: {
  agent: StoredAgent;
  /** Every tool the owner could give it, with the connector each comes from. */
  catalog: { name: string; connector: string | null }[];
  /** The servers, orgs and accounts open to the owner, by connector. */
  instances: Record<string, Instance[]>;
  canEdit: boolean;
}): React.ReactNode {
  const [state, dispatch] = useReducer(reducer, agent.connectorInstances, init);
  const { refresh, pending } = useRefresh();
  const choices = accountChoices(state, agent.tools, catalog, instances);
  if (choices.length === 0) return null;

  // A change the model takes is a save: send the bot with it, then say how it went.
  const change = async (action: AccountsAction) => {
    const next = reducer(state, action);
    if (next === state) return;
    dispatch(action);
    const result = await sendJsonFull(`/api/agents/${agent.id}`, 'PUT', requestBody(agent, next));
    if (result.error) {
      dispatch({
        type: 'failed',
        message: saveRefusal(result.data, 'Where it may reach could not be saved.'),
      });
      return;
    }
    dispatch({ type: 'saved' });
    refresh();
  };

  const busy = state.saving || pending;
  const error = errorLine(state);

  return (
    <section aria-labelledby="bot-accounts" className={cardClass()}>
      <h2 id="bot-accounts" className="text-sm font-semibold">
        Servers, orgs and accounts
      </h2>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Its tools can reach every one open to you. Untick one to keep this bot away from it. Of the
        organization&rsquo;s accounts for a product, it works through the one left ticked that can
        do the most.
      </p>
      <div className="mt-3 space-y-3">
        {choices.map((choice) => (
          <fieldset key={choice.connector}>
            <legend className="sr-only">{choice.connector}</legend>
            {choice.servers.map((server) => (
              <label key={server.key} className="flex items-center gap-2 py-1 text-sm">
                <input
                  type="checkbox"
                  checked={server.on}
                  disabled={!canEdit || busy}
                  onChange={(event) =>
                    void change({
                      type: 'toggled',
                      all: choice.servers.map((each) => each.key),
                      key: server.key,
                      on: event.target.checked,
                    })
                  }
                />
                {server.label}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
