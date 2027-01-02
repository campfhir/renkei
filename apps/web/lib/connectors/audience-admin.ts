/**
 * Writing who a connector is for: the roles whose holders are offered it
 * (`OrgSettings.connectorAudiences`, capability key → role ids; none is
 * everyone). Set from the connector's page, a whole list at a time, and
 * from a role's page, one connector on or off. lib/connectors/audience.ts
 * reads it.
 *
 * Takes effect at once for tools (the catalog cache is invalidated here
 * and the settings row moves the tool-surface version): a connected
 * person outside the new audience loses the tools on their next request.
 */

import { getDataStore } from '@renkei/db';
import { getInstance as getAdManagerInstance } from '@renkei/connector-admanager';
import { getInstance as getMirthInstance } from '@renkei/connector-mirth';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { recordAuditEvent } from '@/lib/audit-events';
import { togglableConnectors } from '@/lib/connector-catalog';
import { parseInstanceKey } from '@/lib/connectors/instance-keys';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { invalidateToolCatalogCache } from '@/lib/mcp-tools/tool-catalog';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { SALESFORCE_ADMIN_KIND, SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import type { Session } from '@/lib/session';

/** The most roles one connector may name: a list an administrator reads. */
export const MAX_ROLES = 50;

export type AudienceProblem = 'connector' | 'role' | 'many' | 'settings';

/** How each reason an audience was not saved is answered. */
export const AUDIENCE_PROBLEMS: Record<AudienceProblem, [number, string]> = {
  connector: [404, 'Unknown connector'],
  role: [400, 'There is no such role.'],
  many: [400, `At most ${MAX_ROLES} roles`],
  settings: [500, 'Could not save org settings'],
};

/**
 * A product's key, or the key of a registered Mirth or ADManager Plus
 * server or of a Salesforce org: each is a connector of its own.
 */
export async function knownConnector(capabilityKey: string): Promise<boolean> {
  if (togglableConnectors().some((entry) => entry.capabilityKey === capabilityKey)) return true;
  const instance = parseInstanceKey(capabilityKey);
  if (!instance) return false;
  switch (instance.product) {
    case 'mirth': {
      const found = await getMirthInstance(instance.instanceId);
      return found.ok && found.val !== null;
    }
    case 'admanager': {
      const found = await getAdManagerInstance(instance.instanceId);
      return found.ok && found.val !== null;
    }
    case 'salesforce':
    case 'salesforce-admin': {
      const kind = instance.product === 'salesforce' ? SALESFORCE_CRM_KIND : SALESFORCE_ADMIN_KIND;
      const orgs = await listSalesforceConnectors(kind);
      return orgs.some((org) => org.key === instance.instanceId);
    }
  }
}

/**
 * The roles a change leaves a connector with: the whole list as the
 * connector's page sends it, or one role put on or taken off, as a
 * role's page does.
 */
export type AudienceChange = { roleIds: readonly string[] } | { roleId: string; offered: boolean };

/** Pure: the list a change leaves, each role once. */
export function rolesAfter(current: readonly string[], change: AudienceChange): string[] {
  if ('roleIds' in change) return [...new Set(change.roleIds)];
  const others = current.filter((id) => id !== change.roleId);
  return change.offered ? [...others, change.roleId] : others;
}

/**
 * Say which roles a connector is for. The role ids it is left with, or
 * why nothing was saved.
 */
export async function setConnectorRoles(
  session: Session,
  capabilityKey: string,
  change: AudienceChange
): Promise<{ ok: true; roleIds: string[] } | { ok: false; problem: AudienceProblem }> {
  if (!(await knownConnector(capabilityKey))) return { ok: false, problem: 'connector' };
  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} set who the {capabilityKey} connector is for, but the org settings could not be read; nothing was saved: {error}',
      {
        component: 'connectors/audience',
        ...who(session),
        capabilityKey,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return { ok: false, problem: 'settings' };
  }
  const roleIds = rolesAfter(settings.val.connectorAudiences[capabilityKey] ?? [], change);
  if (roleIds.length > MAX_ROLES) return { ok: false, problem: 'many' };
  const roles = await getDataStore().roles.list();
  const known = new Set(roles.map((role) => role.id));
  if (!roleIds.every((id) => known.has(id))) return { ok: false, problem: 'role' };

  // Rewrite the whole map: an emptied rule is dropped rather than kept as
  // an empty list, so "everyone" has one representation.
  const connectorAudiences = { ...settings.val.connectorAudiences };
  if (roleIds.length === 0) delete connectorAudiences[capabilityKey];
  else connectorAudiences[capabilityKey] = roleIds;
  const saved = await setOrgSettings({ connectorAudiences });
  if (!saved.ok) {
    logger.error(
      '{actor} set the {capabilityKey} connector to be for {roles} role(s), but the org settings were not saved; it is for whoever it was for before: {error}',
      {
        component: 'connectors/audience',
        ...who(session),
        capabilityKey,
        roles: roleIds.length,
        error: saved.err.message ?? saved.err.type,
      }
    );
    return { ok: false, problem: 'settings' };
  }
  // Org-wide: every cached catalog in the tenant may now be wrong about
  // which tools register for whom.
  invalidateToolCatalogCache();
  const names = roles.filter((role) => roleIds.includes(role.id)).map((role) => role.name);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'connector.audience_updated',
    targetKind: 'connector',
    targetLabel: capabilityKey,
    details: { roleIds, roles: names },
  });
  logger.info('{actor} set the {capabilityKey} connector to be for {audience}', {
    component: 'connectors/audience',
    ...who(session),
    capabilityKey,
    audience: names.length === 0 ? 'everyone' : `the roles ${names.join(', ')}`,
    roleIds,
  });
  return { ok: true, roleIds };
}

/** The connectors a role's page lists: what it is named, and which roles it is for. */
export interface RoleConnector {
  capabilityKey: string;
  label: string;
  /** The roles it is for, by id; none is everyone. */
  roleIds: string[];
}

/**
 * Every connector an administrator can restrict by product, and any
 * server or org of one that is already restricted, in the catalogue's
 * order. Null when the settings could not be read.
 */
export async function roleConnectors(): Promise<RoleConnector[] | null> {
  const settings = await getOrgSettings();
  if (!settings.ok) return null;
  const audiences = settings.val.connectorAudiences;
  const products = togglableConnectors().map((entry) => ({
    capabilityKey: entry.capabilityKey,
    label: entry.label,
    roleIds: audiences[entry.capabilityKey] ?? [],
  }));
  const listed = new Set(products.map((product) => product.capabilityKey));
  const others = Object.entries(audiences)
    .filter(([key, roleIds]) => !listed.has(key) && roleIds.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([capabilityKey, roleIds]) => ({ capabilityKey, label: capabilityKey, roleIds }));
  return [...products, ...others];
}
