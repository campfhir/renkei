/**
 * invariant: a bot's tools reach every server, org or account open to its
 * owner until one is unticked.
 *
 * why: a tick saves at once, through the bot's ordinary save, which replaces
 * the whole bot, so the request is the bot as it stands with its list changed.
 */

import { instanceOn, toggledInstances } from '@/lib/connectors/instance-keys';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface Instance {
  key: string;
  label: string;
}

export interface AccountsState {
  saved: string[];
  /** invariant: `saved`, with a change on its way laid over. */
  shown: string[];
  saving: boolean;

  error: string | null;
}

export type AccountsAction =
  /** invariant: `all` is every key of the box's connector. */
  | { type: 'toggled'; all: readonly string[]; key: string; on: boolean }
  | { type: 'saved' }
  | { type: 'failed'; message: string };

export function init(connectorInstances: readonly string[]): AccountsState {
  return {
    saved: [...connectorInstances],
    shown: [...connectorInstances],
    saving: false,
    error: null,
  };
}

export function reducer(state: AccountsState, action: AccountsAction): AccountsState {
  switch (action.type) {
    case 'toggled': {
      // invariant: one save at a time.
      if (state.saving) return state;
      const shown = toggledInstances(state.shown, action.all, action.key, action.on);
      // invariant: a box already as asked, or the last one left ticked, changes nothing.
      if (JSON.stringify(shown) === JSON.stringify([...state.shown].sort())) return state;
      return { ...state, shown, saving: true, error: null };
    }
    case 'saved':
      return { ...state, saved: state.shown, saving: false };
    case 'failed':
      // why: the change did not happen, so the boxes go back to what is stored.
      return { ...state, shown: state.saved, saving: false, error: action.message };
  }
}

export interface AccountChoice {
  connector: string;
  servers: { key: string; label: string; on: boolean }[];
}

export function accountChoices(
  state: AccountsState,
  tools: readonly string[],
  catalog: readonly { name: string; connector: string | null }[],
  instances: Readonly<Record<string, readonly Instance[]>>
): AccountChoice[] {
  const used = new Set(
    catalog.filter((tool) => tools.includes(tool.name)).map((tool) => tool.connector)
  );
  return Object.entries(instances)
    .filter(([connector, servers]) => used.has(connector) && servers.length > 1)
    .map(([connector, servers]) => {
      const all = servers.map((server) => server.key);
      return {
        connector,
        servers: servers.map((server) => ({
          key: server.key,
          label: server.label,
          on: instanceOn(state.shown, all, server.key),
        })),
      };
    })
    .sort((left, right) => left.connector.localeCompare(right.connector));
}

export function requestBody(agent: StoredAgent, state: AccountsState): AgentSaveBody {
  return savePayloadOf(agent, { connectorInstances: state.shown });
}

export function errorLine(state: AccountsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
