/**
 * invariant: an account is a service account an admin signed in for the
 * organization (docs/organization-accounts.md). Three rules, all here and
 * all pure:
 *
 *   - A person's own connection comes first. An organization account is
 *     only ever a fallback, for a person who has not connected the
 *     product themselves.
 *   - An account is open to the people the admin named and to the members
 *     of the groups the admin named, and to nobody else, an admin
 *     included, unless they are on the list. Nobody named is nobody.
 *   - The ceiling is the most anything does through the account, whatever
 *     the bot using it is allowed: `read` hides every tool that changes
 *     something, `write` leaves the bot's own permissions to decide.
 *
 * why: a product may have several accounts, so one can read while another
 * may change things. A bot's owner can keep it to some of them; of those
 * left open to the work, it goes through one that may make changes before
 * one that only reads, then the first by name, so the answer does not move
 * from one task to the next.
 */

import type {
  OrganizationAccountCeiling,
  OrganizationAccountProduct,
  OrganizationAccountRecord,
} from '@renkei/db';

export type { OrganizationAccountCeiling, OrganizationAccountProduct };

/** invariant: in the order the page lists them. */
export const ACCOUNT_PRODUCTS: readonly OrganizationAccountProduct[] = [
  'jira',
  'jsm',
  'confluence',
  'salesforce',
  'sharepoint',
];

/**
 * invariant: a Salesforce account is an account of one org among several
 * (its `connectorKey`) and signs in through that org's own app.
 */
export const CONNECTABLE_PRODUCTS: readonly OrganizationAccountProduct[] = ACCOUNT_PRODUCTS;

export const PRODUCT_LABELS: Record<OrganizationAccountProduct, string> = {
  jira: 'Jira',
  jsm: 'Jira Service Management',
  confluence: 'Confluence',
  salesforce: 'Salesforce',
  sharepoint: 'SharePoint',
};

export function productOf(value: unknown): OrganizationAccountProduct | null {
  return ACCOUNT_PRODUCTS.find((product) => product === value) ?? null;
}

export function ceilingOf(value: unknown): OrganizationAccountCeiling | null {
  return value === 'read' || value === 'write' ? value : null;
}

export const CEILING_CHOICES: readonly {
  value: OrganizationAccountCeiling;
  label: string;
  detail: string;
}[] = [
  {
    value: 'read',
    label: 'Read only',
    detail: 'Bots can look things up through this account and change nothing.',
  },
  {
    value: 'write',
    label: 'May make changes',
    detail: 'Bots can also create and change things, as far as each bot’s own permissions allow.',
  },
];

/**
 * why: one subject for all of them, where a person's would be: a grant is
 * one row per provider account, and two accounts of ours may be the same
 * service account with different ceilings.
 */
export const ORGANIZATION_GRANT_SUBJECT = 'org:accounts';

/**
 * invariant: `groups` are the ones the person's last sign-in carried.
 *
 * invariant: `organization` is nobody at all: a bot the organization owns,
 * working on a schedule or an event with no person behind the task. The
 * admins who made the accounts made the bot, so every account is open to
 * it, among those it is kept to.
 */
export interface AccountUser {
  subject: string;
  groups: readonly string[];
  organization?: true;
}

export type AccountAccess = Pick<
  OrganizationAccountRecord,
  'id' | 'product' | 'connectorKey' | 'name' | 'ceiling' | 'subjects' | 'groups'
> & { providerAccountId: string | null; provider: string | null };

/** why: until the service account has been signed in there is nothing to use. */
export function isConnected(
  account: Pick<AccountAccess, 'provider' | 'providerAccountId'>
): boolean {
  return account.provider !== null && account.providerAccountId !== null;
}

export function mayUse(
  account: Pick<AccountAccess, 'subjects' | 'groups'>,
  user: AccountUser
): boolean {
  if (user.organization) return true;
  if (account.subjects.includes(user.subject)) return true;
  return account.groups.some((group) => user.groups.includes(group));
}

/** invariant: ordered by name. */
export function accountsOpenTo<T extends AccountAccess>(
  accounts: readonly T[],
  product: OrganizationAccountProduct,
  user: AccountUser,
  connectorKey: string | null = null
): T[] {
  return accounts
    .filter(
      (account) =>
        account.product === product &&
        (connectorKey === null || account.connectorKey === connectorKey) &&
        isConnected(account) &&
        mayUse(account, user)
    )
    .sort(
      (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)
    );
}

/** invariant: the connector's name as the tool list has it. */
export const CONNECTOR_OF_PRODUCT: Record<OrganizationAccountProduct, string> = {
  jira: 'jira',
  jsm: 'jsm',
  confluence: 'atlassian-confluence',
  salesforce: 'salesforce',
  sharepoint: 'sharepoint',
};

/**
 * example: `jira:<account id>`, the way a bot's servers and orgs are named
 * (lib/connectors/instance-keys.ts). A bot's owner unticks the ones it
 * should keep away from.
 */
export function accountKey(product: OrganizationAccountProduct, accountId: string): string {
  return `${CONNECTOR_OF_PRODUCT[product]}:${accountId}`;
}

/**
 * invariant: `only` is the bot's list of servers, orgs and accounts, read
 * product by product like the rest of it: with an account of this product
 * named, only those named; with none named, every one. A named account
 * that is gone leaves the bot with the others it named, or with none,
 * never with one it was kept away from.
 */
export function keptToAccounts<T extends Pick<AccountAccess, 'id'>>(
  accounts: readonly T[],
  product: OrganizationAccountProduct,
  only: readonly string[] | undefined
): T[] {
  const prefix = `${CONNECTOR_OF_PRODUCT[product]}:`;
  const named = (only ?? []).filter((key) => key.startsWith(prefix));
  if (named.length === 0) return [...accounts];
  return accounts.filter((account) => named.includes(accountKey(product, account.id)));
}

/**
 * invariant: one that may make changes before one that only reads, the
 * order within each kept.
 *
 * why: a person on both lists is allowed the changes, and the tools a bot
 * is built from are listed from the same choice; a bot that should only
 * read is kept to the read-only account by its owner.
 */
export function mostCapableFirst<T extends Pick<AccountAccess, 'ceiling'>>(
  accounts: readonly T[]
): T[] {
  return [
    ...accounts.filter((account) => ceilingAllowsChanges(account.ceiling)),
    ...accounts.filter((account) => !ceilingAllowsChanges(account.ceiling)),
  ];
}

/**
 * security: SharePoint's scopes alone, so the organization's Microsoft
 * sign-in can never read anybody's mail, files, chats or notes, and no
 * more of them than its ceiling lets a bot use. A read-only account cannot
 * change anything even if a tool that does slipped through; one that may
 * make changes gets what the organization's app allows of writing and of
 * changing a list's shape. `allowed` is the app's own scope list, so the
 * sign-in never asks for what the organization did not register.
 */
export function sharepointAccountScopes(
  ceiling: OrganizationAccountCeiling,
  allowed: readonly string[]
): string[] {
  const wanted = ceilingAllowsChanges(ceiling)
    ? ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All']
    : ['Sites.Read.All'];
  return wanted.filter((scope) => allowed.includes(scope));
}

/**
 * why: SharePoint's sign-in asks Microsoft for no more than the ceiling
 * allows (`sharepointAccountScopes`, above), so a new ceiling needs a new
 * sign-in. One made for "may make changes" would go on carrying the write
 * scopes under "read only", and one made for "read only" cannot write; so
 * it is signed out and the admin signs it in again.
 */
export function signInFollowsCeiling(product: OrganizationAccountProduct): boolean {
  return product === 'sharepoint';
}

export function grantsSharePoint(scopes: readonly string[]): boolean {
  return scopes.some((scope) => scope.startsWith('Sites.'));
}

export function ceilingAllowsChanges(ceiling: OrganizationAccountCeiling): boolean {
  return ceiling === 'write';
}

export function audienceLine(
  account: Pick<AccountAccess, 'subjects' | 'groups'>,
  nameOf: (subject: string) => string
): string {
  const people = account.subjects.map(nameOf);
  const groups = account.groups.map((group) => `everyone in ${group}`);
  const all = [...people, ...groups];
  if (all.length === 0) return 'Nobody yet';
  if (all.length <= 3) return all.join(', ');
  return `${all.slice(0, 2).join(', ')} and ${all.length - 2} more`;
}

/**
 * invariant: open to everyone the work is for (the person the bot works
 * as and, for a shared bot's task, whoever asked), among those the bot is
 * kept to, the most capable first; null when there is none.
 */
export function chooseAccount<T extends AccountAccess>(
  accounts: readonly T[],
  product: OrganizationAccountProduct,
  users: readonly AccountUser[],
  only?: readonly string[],
  connectorKey: string | null = null
): T | null {
  const [first, ...rest] = users;
  if (!first) return null;
  const open = accountsOpenTo(accounts, product, first, connectorKey).filter((account) =>
    rest.every((user) => mayUse(account, user))
  );
  return mostCapableFirst(keptToAccounts(open, product, only))[0] ?? null;
}
