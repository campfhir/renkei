/**
 * Which connectors a person is in the audience of.
 *
 * An admin scopes a connector to the people who hold certain roles
 * (`OrgSettings.connectorAudiences`, capability key → role ids). Everyone
 * else must neither see its card nor have its tools registered. This
 * module answers per subject, from the data store — the roles the person
 * holds now, whichever way they signed in — never from a token, because
 * agent-run tokens carry none and a stale token must not widen anything.
 *
 * Fails CLOSED. An unreadable settings row or identity means "outside every
 * audience", never "inside": a restriction that silently lapses when a query
 * fails is worse than no restriction, because nobody is watching for it.
 * Note this is the opposite default from readConnectorConfigCached, whose
 * failure degrades to the connector being unavailable — both land on "less
 * access", which is the point.
 */

import { getOrgSettings } from '@renkei/settings';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { getDataStore } from '@renkei/db';

/** What the capability projection needs: the org's rule keys, and this caller's share of them. */
export interface AudienceResolution {
  restrictedConnectors: string[];
  allowedConnectors: string[];
}

/** The audience gate's verdict per capability key, for the connectors page. */
export type AudienceAllows = (capabilityKey: string) => boolean;

/** The rule keys that actually restrict — an empty list is "everyone", not a rule. */
export function restrictedKeys(audiences: Record<string, readonly string[]>): string[] {
  return Object.entries(audiences)
    .filter(([, values]) => values.length > 0)
    .map(([key]) => key);
}

/** Pure: the restricted keys that name a role the person holds. */
export function allowedKeys(
  audiences: Record<string, readonly string[]>,
  roleIds: readonly string[]
): string[] {
  const held = new Set(roleIds);
  return restrictedKeys(audiences).filter((key) => audiences[key].some((value) => held.has(value)));
}

/** Everything closed: the shape returned when the rules or the identity could not be read. */
function closed(restricted?: string[]): AudienceResolution {
  return {
    restrictedConnectors: restricted ?? CONNECTOR_CATALOG.map((entry) => entry.capabilityKey),
    allowedConnectors: [],
  };
}

/** The ids of the roles a person holds, each once; null when they could not be read. */
export async function rolesOf(subject: string): Promise<string[] | null> {
  try {
    const held = await getDataStore().roles.ofPerson(subject);
    return [...new Set(held.map((row) => row.roleId))];
  } catch {
    return null;
  }
}

export async function resolveAudience(subject: string): Promise<AudienceResolution> {
  const settings = await getOrgSettings();
  if (!settings.ok) return closed();
  const audiences = settings.val.connectorAudiences ?? {};
  const restricted = restrictedKeys(audiences);
  if (restricted.length === 0) return { restrictedConnectors: [], allowedConnectors: [] };

  const held = await rolesOf(subject);
  if (!held) return closed(restricted);
  return { restrictedConnectors: restricted, allowedConnectors: allowedKeys(audiences, held) };
}

/** The same answer as a predicate, for the connectors page's catalog. */
export async function resolveAudienceAllows(subject: string): Promise<AudienceAllows> {
  const resolution = await resolveAudience(subject);
  const restricted = new Set(resolution.restrictedConnectors);
  const allowed = new Set(resolution.allowedConnectors);
  return (capabilityKey) => !restricted.has(capabilityKey) || allowed.has(capabilityKey);
}
