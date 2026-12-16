/**
 * invariant: scopes only, read through the data store: nothing here opens
 * a token, so a page that lists tools can ask as freely as the MCP endpoint
 * does (rules.ts has the rules; this reads the rows and asks them).
 *
 * security: fails closed. A person whose groups cannot be read is in no
 * group, and an account whose grant row is missing is not connected: both
 * land on "no organization account", never on one that was not meant for
 * them.
 */

import { isOrganizationBot } from '@renkei/agents';
import { getDataStore } from '@renkei/db';
import { idpGroupsFor } from '@/lib/identity';
import { grantRow } from '@/lib/mcp-tools/grant-row';
import { PROVIDER_OF_PRODUCT } from './accounts';
import {
  ORGANIZATION_GRANT_SUBJECT,
  CEILING_CHOICES,
  CONNECTOR_OF_PRODUCT,
  CONNECTABLE_PRODUCTS,
  accountKey,
  accountsOpenTo,
  ceilingAllowsChanges,
  chooseAccount,
  mayUse,
  grantsSharePoint,
  sharepointAccountScopes,
  type AccountUser,
  type OrganizationAccountCeiling,
  type OrganizationAccountProduct,
} from './rules';

export interface WorkFor {
  subject: string;
  /**
   * invariant: the person a shared bot's task is for (a run token's `askedBy`); absent for the owner's own.
   */
  askedBy?: string | null;
  /**
   * invariant: the servers, orgs and accounts the bot is kept to (a run token's list); absent means every one.
   */
  only?: readonly string[];
}

type GrantRow = NonNullable<Awaited<ReturnType<typeof grantRow>>>;

export interface ProductConnection {
  row: GrantRow;
  /** invariant: null when the connection is the person's own. */
  organization: { id: string; name: string; ceiling: OrganizationAccountCeiling } | null;
}

async function userOf(subject: string): Promise<AccountUser> {
  if (isOrganizationBot(subject)) return { subject, groups: [], organization: true };
  const groups = await idpGroupsFor(subject);
  return { subject, groups: groups.ok ? groups.val : [] };
}

/**
 * invariant: a bot the organization owns works as nobody: for the person
 * who asked it alone, and with nobody asking, for the organization itself
 * (rules.ts, `organization`).
 */
export async function usersOf(work: WorkFor): Promise<AccountUser[]> {
  if (isOrganizationBot(work.subject) && work.askedBy) return [await userOf(work.askedBy)];
  const users = [await userOf(work.subject)];
  if (work.askedBy && work.askedBy !== work.subject) users.push(await userOf(work.askedBy));
  return users;
}

/**
 * security: open to the person the bot works as and, for a task somebody
 * else asked for, to that person too: a bot shared with a colleague is no
 * way around an account's list.
 */
export async function organizationConnectionFor(
  product: OrganizationAccountProduct,
  work: WorkFor
): Promise<ProductConnection | undefined> {
  const store = getDataStore();
  const accounts = await store.organizationAccounts.listForProduct(product);
  if (accounts.length === 0) return undefined;

  const users = await usersOf(work);
  const account = chooseAccount(accounts, product, users, work.only);
  if (!account) return undefined;

  const grants = await store.providerGrants.listForSubject(ORGANIZATION_GRANT_SUBJECT, {
    provider: PROVIDER_OF_PRODUCT[product],
  });
  const grant = grants.find((candidate) => candidate.accountId === account.providerAccountId);
  if (!grant) return undefined;
  return {
    row: {
      provider_account_id: grant.accountId,
      requested_scopes: grant.requestedScopes,
      granted_scopes:
        product === 'sharepoint'
          ? sharepointScopesOf(account.ceiling, grant.requestedScopes, grant.grantedScopes)
          : grant.grantedScopes,
    },
    organization: { id: account.id, name: account.name, ceiling: account.ceiling },
  };
}

/**
 * vendor: SharePoint rides the one Microsoft grant with Outlook and the
 * rest, so a person has SharePoint of their own only when that grant
 * carries its scopes: someone who connected Microsoft for mail alone has
 * none.
 */
export async function ownConnection(
  product: OrganizationAccountProduct,
  subject: string
): Promise<GrantRow | undefined> {
  const own = await grantRow(PROVIDER_OF_PRODUCT[product], subject);
  if (!own || product !== 'sharepoint') return own;
  return grantsSharePoint(own.granted_scopes ?? own.requested_scopes) ? own : undefined;
}

/**
 * invariant: a person's own connection first; the organization's account only when they have none.
 */
export async function connectionFor(
  product: OrganizationAccountProduct,
  work: WorkFor
): Promise<ProductConnection | undefined> {
  const own = await ownConnection(product, work.subject);
  if (own) return { row: own, organization: null };
  return organizationConnectionFor(product, work);
}

/**
 * vendor: Microsoft can put every scope the tenant consented to for the
 * app into a token, mail included, so the token's own list is never taken
 * alone: only what was asked for and granted, and of that no more than the
 * ceiling allows.
 */
function sharepointScopesOf(
  ceiling: OrganizationAccountCeiling,
  requested: readonly string[],
  granted: readonly string[] | null
): string[] {
  const both = granted ? requested.filter((scope) => granted.includes(scope)) : [...requested];
  return sharepointAccountScopes(ceiling, both);
}

/**
 * why: a change asked earlier (an upload whose file comes later) goes out
 * only if, when it does, an account signed in as that service account is
 * still open to everyone the work is for and still may make changes, and
 * the person has not since connected the product themselves.
 */
export async function organizationAccountMayChange(
  product: OrganizationAccountProduct,
  providerAccountId: string,
  work: Pick<WorkFor, 'subject' | 'askedBy'>
): Promise<boolean> {
  if (await ownConnection(product, work.subject)) return false;
  const users = await usersOf(work);
  const [first, ...rest] = users;
  if (!first) return false;
  const accounts = await getDataStore().organizationAccounts.listForProduct(product);
  return accountsOpenTo(accounts, product, first).some(
    (account) =>
      account.providerAccountId === providerAccountId &&
      ceilingAllowsChanges(account.ceiling) &&
      rest.every((user) => mayUse(account, user))
  );
}

export function readsOnly(connection: ProductConnection | undefined): boolean {
  return connection?.organization?.ceiling === 'read';
}

/**
 * why: only the products they have not connected themselves: their own
 * connection is used there, and there is nothing to choose.
 */
export async function accountChoicesFor(
  subject: string
): Promise<Record<string, { key: string; label: string }[]>> {
  const store = getDataStore();
  const user = await userOf(subject);
  const choices: Record<string, { key: string; label: string }[]> = {};
  // why: Salesforce is chosen org by org, with the bot's other servers and orgs.
  for (const product of CONNECTABLE_PRODUCTS.filter((one) => one !== 'salesforce')) {
    if (await ownConnection(product, subject)) continue;
    const open = accountsOpenTo(
      await store.organizationAccounts.listForProduct(product),
      product,
      user
    );
    if (open.length === 0) continue;
    choices[CONNECTOR_OF_PRODUCT[product]] = open.map((account) => ({
      key: accountKey(product, account.id),
      label: `${account.name} (organization account, ${ceilingWords(account.ceiling)})`,
    }));
  }
  return choices;
}

function ceilingWords(ceiling: OrganizationAccountCeiling): string {
  const choice = CEILING_CHOICES.find((candidate) => candidate.value === ceiling);
  return (choice?.label ?? ceiling).toLowerCase();
}
