/**
 * invariant: what any given user (or an agent acting for them) sees is the
 * capabilities connectors declare, filtered through five gates (RENKEI.md
 * Decisions #12 and #13), applied in this order:
 *
 *   1. the org-admin's capability policy: is the capability enabled for the
 *      org at all, and within what constraints;
 *   2. the caller's roles: a capability that names a requiredRole is
 *      invisible to anyone not holding it;
 *   3. the connector's audience: a connector the org-admin restricted to
 *      certain people exposes nothing to anyone else;
 *   4. the user's provisioned connectors: an unprovisioned connector
 *      exposes nothing;
 *   5. the user's own expose/hide choices.
 *
 * security: the MCP tool list and the A2A Agent Card are per-user projections
 * of this filtering, never a global catalog. Policy comes from org-admin
 * configuration and user preferences, and nothing downstream (a model, an
 * agent, a tool argument) can widen it.
 */

/**
 * invariant: 'read' observes; 'act' mutates. The distinction is what org-wide
 * read-only mode filters on.
 */
export type CapabilityKind = 'read' | 'act';

export interface CapabilityDescriptor {
  /** invariant: stable; for MCP tools this is the tool name. */
  id: string;
  /** example: 'jira', 'webex'. */
  connector: string;
  kind: CapabilityKind;
  /**
   * security: a role the caller must hold to see this capability at all (e.g.
   * 'renkei-operator'), or undefined for no restriction. Checked against the
   * caller's own roles (gate 2). It is a ceiling a connector or tool declares,
   * not something the caller or org policy can widen.
   */
  requiredRole?: string;
}

/** invariant: gate 1, the org-admin's envelope. */
export interface OrgCapabilityPolicy {
  /**
   * invariant: org-wide read-only mode: no 'act' capability is exposed to
   * anyone.
   */
  readOnly: boolean;

  disabledConnectors: readonly string[];

  disabledCapabilities: readonly string[];
  /**
   * security: a connector listed here exposes nothing unless the caller's
   * `allowedConnectors` names it; absent from this list means everyone.
   *
   * why: required rather than optional so a caller building a policy cannot
   * forget the gate exists.
   */
  restrictedConnectors: readonly string[];
}

export interface UserCapabilitySelection {
  /** invariant: connectors this user has linked an account for. */
  provisionedConnectors: readonly string[];
  /**
   * invariant: capabilities this user chose not to surface to models and
   * agents.
   */
  hiddenCapabilities: readonly string[];
  /**
   * invariant: gate 2, the caller's own roles (e.g. from their MCP token or
   * browser session). Empty when the caller's roles are unknown or they hold
   * none; a capability with no requiredRole is unaffected either way.
   */
  roles?: readonly string[];
  /**
   * security: gate 3: of the org's restricted connectors, the ones this caller
   * is in the audience of. Resolved from the caller's recorded identity (never
   * from a token: agent-run tokens carry none), and only ever consulted for a
   * connector in `restrictedConnectors`, so it cannot widen anything.
   */
  allowedConnectors?: readonly string[];
  /**
   * security: connectors this caller reaches through an account whose holder
   * allows reading only: the organization's service account with a read-only
   * ceiling. No 'act' capability of such a connector is exposed, whatever else
   * the caller is allowed: the ceiling is the account's, not theirs.
   */
  readOnlyConnectors?: readonly string[];
}

/** invariant: everything enabled: the single-org deployment default. */
export const OPEN_ORG_POLICY: OrgCapabilityPolicy = {
  readOnly: false,
  disabledConnectors: [],
  disabledCapabilities: [],
  restrictedConnectors: [],
};

export interface CapabilityProjection {
  allows(capability: CapabilityDescriptor): boolean;
}

/**
 * invariant: the gates compose by AND: each can only narrow, never widen, what
 * an earlier gate allowed.
 */
export function createProjection(
  org: OrgCapabilityPolicy,
  user: UserCapabilitySelection
): CapabilityProjection {
  const disabledConnectors = new Set(org.disabledConnectors);
  const disabledCapabilities = new Set(org.disabledCapabilities);
  const provisioned = new Set(user.provisionedConnectors);
  const hidden = new Set(user.hiddenCapabilities);
  const roles = new Set(user.roles ?? []);
  const restricted = new Set(org.restrictedConnectors);
  const allowed = new Set(user.allowedConnectors ?? []);
  const readOnlyConnectors = new Set(user.readOnlyConnectors ?? []);

  return {
    allows(capability: CapabilityDescriptor): boolean {
      if (org.readOnly && capability.kind === 'act') return false;
      if (readOnlyConnectors.has(capability.connector) && capability.kind === 'act') return false;
      if (disabledConnectors.has(capability.connector)) return false;
      if (disabledCapabilities.has(capability.id)) return false;
      if (capability.requiredRole && !roles.has(capability.requiredRole)) return false;
      if (restricted.has(capability.connector) && !allowed.has(capability.connector)) return false;
      if (!provisioned.has(capability.connector)) return false;
      if (hidden.has(capability.id)) return false;
      return true;
    },
  };
}

export function spaceCapabilities(
  declared: readonly CapabilityDescriptor[],
  org: OrgCapabilityPolicy,
  user: UserCapabilitySelection
): CapabilityDescriptor[] {
  const projection = createProjection(org, user);
  return declared.filter((capability) => projection.allows(capability));
}
