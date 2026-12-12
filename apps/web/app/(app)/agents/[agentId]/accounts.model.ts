/**
 * "Servers, orgs and accounts" on a bot's "What it may do" tab
 * (accounts-panel.tsx): where a connector is connected more than once
 * (two Salesforce orgs, three Mirth servers, the organization's account
 * beside the owner's own), which of them the bot may reach.
 *
 * A bot's tools reach every one open to its owner until one is unticked.
 * A tick saves at once, through the bot's ordinary save, which replaces
 * the whole bot: the request is the bot as it stands with its list
 * changed. What is stored is `connectorInstances`, and what a tick does
 * to that list is lib/connectors/instance-keys.ts.
 *
 * Tested in accounts.model.test.ts.
 */

import { instanceOn, toggledInstances } from '@/lib/connectors/instance-keys';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

/** One server, org or account of a connector, as the Connectors page names it. */
export interface Instance {
  key: string;
  label: string;
}

export interface AccountsState {
  /** The list as the server last had it. */
  saved: string[];
  /** The list as the boxes show it: `saved`, with a change on its way laid over. */
  shown: string[];
  saving: boolean;
  /** Why the last save was refused, until the next change. */
  error: string | null;
}

export type AccountsAction =
  /** One box ticked or unticked; `all` is every one of its connector's. */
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
      // One save at a time.
      if (state.saving) return state;
      const shown = toggledInstances(state.shown, action.all, action.key, action.on);
      // A box already as asked, or the last one left ticked, changes nothing.
      if (JSON.stringify(shown) === JSON.stringify([...state.shown].sort())) return state;
      return { ...state, shown, saving: true, error: null };
    }
    case 'saved':
      return { ...state, saved: state.shown, saving: false };
    case 'failed':
      // The change did not happen, so the boxes go back to what is stored.
      return { ...state, shown: state.saved, saving: false, error: action.message };
  }
}

/** One connector whose servers the bot can be kept to some of. */
export interface AccountChoice {
  connector: string;
  servers: { key: string; label: string; on: boolean }[];
}

/**
 * The connectors to choose among: those the bot has a tool of and its
 * owner can reach more than one server, org or account of, by name.
 * Every one is on until one is unticked.
 */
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

/** What a tick sends: the whole bot as it stands with its list replaced. */
export function requestBody(agent: StoredAgent, state: AccountsState): AgentSaveBody {
  return savePayloadOf(agent, { connectorInstances: state.shown });
}

/** The line under the boxes when a save was refused. */
export function errorLine(state: AccountsState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}
