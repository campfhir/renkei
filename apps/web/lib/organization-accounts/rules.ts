/**
 * The organization's connector accounts: who may use one, which one a
 * person's work goes through, and what its ceiling lets that work do.
 *
 * An account is a service account an admin signed in for the organization
 * (docs/organization-accounts.md). Three rules, all here and all pure:
 *
 *   - A person's own connection comes first. An organization account is
 *     only ever a fallback, for a person who has not connected the
 *     product themselves.
 *   - An account is open to the people the admin named and to the members
 *     of the groups the admin named, and to nobody else — an admin
 *     included, unless they are on the list. Nobody named is nobody.
 *   - The ceiling is the most anything does through the account, whatever
 *     the bot using it is allowed: `read` hides every tool that changes
 *     something, `write` leaves the bot's own permissions to decide.
 *
 * A product may have several accounts, so one can read while another may
 * change things. A bot's owner can keep it to some of them; of those left
 * open to the work, it goes through one that may make changes before one
 * that only reads, then the first by name, so the answer does not move
 * from one task to the next.
 */

import type {
  OrganizationAccountCeiling,
  OrganizationAccountProduct,
  OrganizationAccountRecord,
} from '@renkei/db';

export type { OrganizationAccountCeiling, OrganizationAccountProduct };

/** The products an organization account can be an account of, in the order the page lists them. */
export const ACCOUNT_PRODUCTS: readonly OrganizationAccountProduct[] = [
  'jira',
  'jsm',
  'confluence',
  'salesforce',
  'sharepoint',
];

/**
 * The products an account can be added for and signed in. A Salesforce
 * account is an account of one org among several (its `connectorKey`)
 * and signs in through that org's own app.
 */
export const CONNECTABLE_PRODUCTS: readonly OrganizationAccountProduct[] = ACCOUNT_PRODUCTS;

/** What a person calls each product. */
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

/** What a ceiling is called on the page, and what it means in a sentence. */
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
 * The subject every organization account's grant is held by, where a
 * person's would be. One name for all of them: a grant is one row per
 * provider account, and two accounts of ours may be the same service
 * account with different ceilings.
 */
export const ORGANIZATION_GRANT_SUBJECT = 'org:accounts';

/**
 * Who is asking: the person, and the roles they hold, by id.
 *
 * `organization` is nobody at all: a bot the organization owns, working
 * on a schedule or an event with no person behind the task. The admins
 * who made the accounts made the bot, so every account is open to it,
 * among those it is kept to.
 */
export interface AccountUser {
  subject: string;
  roleIds: readonly string[];
  organization?: true;
}

/** The part of an account the rules read. */
export type AccountAccess = Pick<
  OrganizationAccountRecord,
  'id' | 'product' | 'connectorKey' | 'name' | 'ceiling' | 'subjects' | 'roleIds'
> & { providerAccountId: string | null; provider: string | null };

/** Whether the service account has been signed in: until then there is nothing to use. */
export function isConnected(
  account: Pick<AccountAccess, 'provider' | 'providerAccountId'>
): boolean {
  return account.provider !== null && account.providerAccountId !== null;
}

/** Whether the admin opened the account to this person, by name or through a role they hold. */
export function mayUse(
  account: Pick<AccountAccess, 'subjects' | 'roleIds'>,
  user: AccountUser
): boolean {
  if (user.organization) return true;
  if (account.subjects.includes(user.subject)) return true;
  return account.roleIds.some((roleId) => user.roleIds.includes(roleId));
}

/** The accounts of a product a person's work could go through, by name. */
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

/** The connector whose tools go through an account of each product, as the tool list names it. */
export const CONNECTOR_OF_PRODUCT: Record<OrganizationAccountProduct, string> = {
  jira: 'jira',
  jsm: 'jsm',
  confluence: 'atlassian-confluence',
  salesforce: 'salesforce',
  sharepoint: 'sharepoint',
};

/**
 * An account as one of several of its connector, the way a bot's servers
 * and orgs are named (lib/connectors/instance-keys.ts): `jira:<account id>`.
 * A bot's owner unticks the ones it should keep away from.
 */
export function accountKey(product: OrganizationAccountProduct, accountId: string): string {
  return `${CONNECTOR_OF_PRODUCT[product]}:${accountId}`;
}

/**
 * The accounts of a product a bot is kept to. `only` is the bot's list of
 * servers, orgs and accounts, read product by product like the rest of
 * it: with an account of this product named, only those named; with none
 * named, every one. A named account that is gone leaves the bot with the
 * others it named, or with none — never with one it was kept away from.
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
 * Of several accounts open to a piece of work, the one it goes through:
 * one that may make changes before one that only reads, then by name. A
 * person on both lists is allowed the changes, and the tools a bot is
 * built from are listed from the same choice; a bot that should only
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
 * The Microsoft Graph scopes a SharePoint account's service account signs
 * in with: SharePoint's alone, so the organization's Microsoft sign-in can
 * never read anybody's mail, files, chats or notes, and no more of them
 * than its ceiling lets a bot use. A read-only account cannot change
 * anything even if a tool that does slipped through; one that may make
 * changes gets what the organization's app allows of writing and of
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
 * Whether the service account's sign-in carries the ceiling itself, so a
 * new ceiling needs a new sign-in: SharePoint's asks Microsoft for no more
 * than the ceiling allows (`sharepointAccountScopes`, above). A sign-in
 * made for "may make changes" would go on carrying the write scopes under
 * "read only", and one made for "read only" cannot write; so it is signed
 * out and the admin signs it in again.
 */
export function signInFollowsCeiling(product: OrganizationAccountProduct): boolean {
  return product === 'sharepoint';
}

/** Whether a Microsoft grant's scopes carry SharePoint at all. */
export function grantsSharePoint(scopes: readonly string[]): boolean {
  return scopes.some((scope) => scope.startsWith('Sites.'));
}

/** Whether a tool that changes something may be offered through an account. */
export function ceilingAllowsChanges(ceiling: OrganizationAccountCeiling): boolean {
  return ceiling === 'write';
}

/** The one line a list shows for who an account is open to. */
export function audienceLine(
  account: Pick<AccountAccess, 'subjects' | 'roleIds'>,
  nameOf: (subject: string) => string,
  roleNameOf: (roleId: string) => string | undefined
): string {
  const people = account.subjects.map(nameOf);
  // A role that is gone names nobody.
  const roles = account.roleIds.flatMap((roleId) => {
    const name = roleNameOf(roleId);
    return name ? [`everyone with ${name}`] : [];
  });
  const all = [...people, ...roles];
  if (all.length === 0) return 'Nobody yet';
  if (all.length <= 3) return all.join(', ');
  return `${all.slice(0, 2).join(', ')} and ${all.length - 2} more`;
}

/**
 * The account a piece of work goes through for a product its person has
 * not connected themselves, or null: open to everyone the work is for
 * (the person the bot works as and, for a shared bot's task, whoever
 * asked), among those the bot is kept to, the most capable first.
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
