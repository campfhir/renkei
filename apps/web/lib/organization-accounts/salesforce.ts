/**
 * Salesforce through the organization's accounts.
 *
 * Salesforce is one connector per org (production, each sandbox), and its
 * tools pick the org and the connection per call (mcp-tools/salesforce/
 * org-choice.ts). So an organization account of Salesforce is an account
 * of one org, and it stands in the same place a person's own connection
 * to that org would: this adds one connection for each org the person has
 * not connected themselves and an account is open to them for.
 *
 * The ceiling is said in the connection's own capabilities: a read-only
 * account's connection carries the reading ones alone
 * (SALESFORCE_READ_SCOPES), so the check every call already makes against
 * its connection refuses a change, and nothing that changes something
 * registers on such connections alone.
 *
 * The CRM connector only: the admin connector builds in an org as a named
 * administrator, which is never the organization's shared account.
 */

import { getDataStore } from '@renkei/db';
import { SALESFORCE, readSalesforceMetadata } from '@renkei/provider-grants';
import type { SalesforceOrg } from '@renkei/connector-salesforce';
import { asRecord } from '@renkei/guards';
import { listSalesforceConnections, type SalesforceConnection } from '@/lib/salesforce-grants';
import { SALESFORCE_READ_SCOPES } from '@/lib/salesforce-scopes';
import { usersOf, type WorkFor } from './connection';
import {
  ORGANIZATION_GRANT_SUBJECT,
  ceilingAllowsChanges,
  chooseAccount,
  type OrganizationAccountCeiling,
} from './rules';

/** A connection that is the organization's, with the account it is. */
export interface OrganizationSalesforceConnection extends SalesforceConnection {
  organization: { id: string; name: string; ceiling: OrganizationAccountCeiling };
}

export function isOrganizationConnection(
  connection: SalesforceConnection
): connection is OrganizationSalesforceConnection {
  return 'organization' in connection;
}

/**
 * The organization's connection for each of `orgs` this work may go
 * through an account of, except the orgs in `connected` (the person's own
 * connections come first). Open to everyone the work is for, as for the
 * other products.
 */
export async function organizationSalesforceConnections(
  work: WorkFor,
  orgs: readonly SalesforceOrg[],
  connected: ReadonlySet<string>
): Promise<OrganizationSalesforceConnection[]> {
  const wanted = orgs.filter((org) => org.enabled && !connected.has(org.key));
  if (wanted.length === 0) return [];
  const store = getDataStore();
  const accounts = await store.organizationAccounts.listForProduct('salesforce');
  if (accounts.length === 0) return [];

  const users = await usersOf(work);
  const grants = await store.salesforceGrants.listConnections(
    ORGANIZATION_GRANT_SUBJECT,
    SALESFORCE
  );
  const connections: OrganizationSalesforceConnection[] = [];
  for (const org of wanted) {
    const account = chooseAccount(accounts, 'salesforce', users, undefined, org.key);
    const grant = grants.find((row) => row.providerAccountId === account?.providerAccountId);
    if (!account || !grant) continue;
    const metadata = readSalesforceMetadata(asRecord(grant.metadata));
    connections.push({
      accountId: grant.providerAccountId,
      connector: org.key,
      displayName: grant.displayName,
      username: metadata.username,
      instanceUrl: metadata.instanceUrl,
      requestedScopes: ceilingAllowsChanges(account.ceiling)
        ? grant.requestedScopes
        : grant.requestedScopes.filter((scope) => SALESFORCE_READ_SCOPES.includes(scope)),
      organization: { id: account.id, name: account.name, ceiling: account.ceiling },
    });
  }
  return connections;
}

/** A person's own connections with the organization's standing in where they have none. */
export async function withOrganizationConnections(
  work: WorkFor,
  orgs: readonly SalesforceOrg[],
  own: readonly SalesforceConnection[]
): Promise<SalesforceConnection[]> {
  const connected = new Set(own.flatMap((connection) => connection.connector ?? []));
  return [...own, ...(await organizationSalesforceConnections(work, orgs, connected))];
}

/**
 * The organization's connections standing in for this work, for the tool
 * list: nothing is read of the orgs or of the person's own connections
 * until the organization has an account of Salesforce at all.
 */
export async function organizationSalesforceFor(
  work: WorkFor,
  openOrgs: () => Promise<SalesforceOrg[]>
): Promise<OrganizationSalesforceConnection[]> {
  const accounts = await getDataStore().organizationAccounts.listForProduct('salesforce');
  if (accounts.length === 0) return [];
  const orgs = await openOrgs();
  const own = await listSalesforceConnections(work.subject, orgs);
  const connected = new Set(own.flatMap((connection) => connection.connector ?? []));
  return organizationSalesforceConnections(work, orgs, connected);
}
