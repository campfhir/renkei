/**
 * security: each org is a connector of its own (`salesforce:<org>`,
 * `salesforce-admin:<org>`), which an admin can keep to an audience.
 * Whether the org named is open to the caller is decided here, on the
 * server, on every call. An org outside the caller's audience, or one the
 * run's token was not given, is left out as if it were not set up, so a
 * call naming it is refused the way an unknown org is.
 */

import type { SalesforceOrg } from '@renkei/connector-salesforce';
import { resolveAudienceAllows, type AudienceAllows } from '@/lib/connectors/audience';
import { instanceKey, withinInstances } from '@/lib/connectors/instance-keys';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import type { SalesforceKind } from '@/lib/salesforce-kinds';

export function openOrgs<Org extends { key: string }>(
  orgs: readonly Org[],
  kind: Pick<SalesforceKind, 'key'>,
  allows: AudienceAllows
): Org[] {
  return orgs.filter((org) => allows(instanceKey(kind.key, org.key)));
}

export interface OrgCaller {
  subject: string;
  connectorInstances?: readonly string[];
}

export async function orgsOpenTo(
  caller: OrgCaller,
  kind: SalesforceKind
): Promise<SalesforceOrg[]> {
  const [orgs, allows] = await Promise.all([
    listSalesforceConnectors(kind),
    resolveAudienceAllows(caller.subject),
  ]);
  return openOrgs(
    orgs,
    kind,
    (key) => allows(key) && withinInstances(key, caller.connectorInstances)
  );
}
