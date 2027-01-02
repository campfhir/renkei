/**
 * The connectors on a role's page (role-connectors.tsx): each connector
 * an administrator can restrict, and whether this role is offered it. A
 * connector no role is named for is everyone's; a tick names this role
 * for it, which closes it to whoever holds none of its roles, and taking
 * the last role off gives it back to everyone. Each tick is saved as it
 * is made. Tested in role-connectors.model.test.ts.
 */

export interface ListedConnector {
  capabilityKey: string;
  label: string;
  /** The roles it is for, by id; none is everyone. */
  roleIds: string[];
}

export interface RoleConnectorsState {
  roleId: string;
  connectors: ListedConnector[];
  /** The connector whose tick is on its way. */
  sending: string | null;
  error: string | null;
}

export type RoleConnectorsAction =
  | { type: 'sent'; capabilityKey: string }
  | { type: 'saved'; capabilityKey: string; roleIds: string[] }
  | { type: 'failed'; error: string };

export function init(input: {
  roleId: string;
  connectors: ListedConnector[];
}): RoleConnectorsState {
  return { ...input, sending: null, error: null };
}

export function reducer(
  state: RoleConnectorsState,
  action: RoleConnectorsAction
): RoleConnectorsState {
  switch (action.type) {
    case 'sent':
      return { ...state, sending: action.capabilityKey, error: null };
    case 'saved':
      return {
        ...state,
        sending: null,
        connectors: state.connectors.map((connector) =>
          connector.capabilityKey === action.capabilityKey
            ? { ...connector, roleIds: action.roleIds }
            : connector
        ),
      };
    case 'failed':
      // The tick goes back to what the server holds.
      return { ...state, sending: null, error: action.error };
  }
}

/** Who a connector is for, as this role sees it. */
export type Offer = 'everyone' | 'this-role' | 'other-roles';

export function offerOf(connector: ListedConnector, roleId: string): Offer {
  if (connector.roleIds.length === 0) return 'everyone';
  return connector.roleIds.includes(roleId) ? 'this-role' : 'other-roles';
}

/** The box is ticked when the role is named for the connector. */
export function ticked(state: RoleConnectorsState, connector: ListedConnector): boolean {
  return offerOf(connector, state.roleId) === 'this-role';
}

/** What a press on a connector's box sends. */
export function tickRequest(
  state: RoleConnectorsState,
  connector: ListedConnector
): { url: string; body: { capabilityKey: string; offered: boolean } } {
  return {
    url: `/api/admin/roles/${state.roleId}/connectors`,
    body: { capabilityKey: connector.capabilityKey, offered: !ticked(state, connector) },
  };
}

/** The word beside a connector: who else has it. */
export function offerLabel(connector: ListedConnector, roleId: string): string {
  switch (offerOf(connector, roleId)) {
    case 'everyone':
      return 'Everyone';
    case 'this-role':
      return connector.roleIds.length === 1
        ? 'Only this role'
        : `${connector.roleIds.length} roles`;
    case 'other-roles':
      return connector.roleIds.length === 1
        ? 'Another role'
        : `${connector.roleIds.length} other roles`;
  }
}
