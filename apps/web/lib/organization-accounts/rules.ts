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
 * change things. With more than one open to a person, a bot's own choice
 * wins when it is one of them; otherwise the first by name, so the answer
 * does not move from one task to the next.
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
];

/**
 * The products whose service account can be signed in today. Salesforce
 * is an account of one org among several and signs in through that org's
 * own app; its sign-in is not built yet.
 */
export const CONNECTABLE_PRODUCTS: readonly OrganizationAccountProduct[] = [
  'jira',
  'jsm',
  'confluence',
];

/** What a person calls each product. */
export const PRODUCT_LABELS: Record<OrganizationAccountProduct, string> = {
  jira: 'Jira',
  jsm: 'Jira Service Management',
  confluence: 'Confluence',
  salesforce: 'Salesforce',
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

/** Who is asking: the person, and the groups their last sign-in carried. */
export interface AccountUser {
  subject: string;
  groups: readonly string[];
}

/** The part of an account the rules read. */
export type AccountAccess = Pick<
  OrganizationAccountRecord,
  'id' | 'product' | 'connectorKey' | 'name' | 'ceiling' | 'subjects' | 'groups'
> & { providerAccountId: string | null; provider: string | null };

/** Whether the service account has been signed in: until then there is nothing to use. */
export function isConnected(
  account: Pick<AccountAccess, 'provider' | 'providerAccountId'>
): boolean {
  return account.provider !== null && account.providerAccountId !== null;
}

/** Whether the admin opened the account to this person, by name or through a group. */
export function mayUse(
  account: Pick<AccountAccess, 'subjects' | 'groups'>,
  user: AccountUser
): boolean {
  if (account.subjects.includes(user.subject)) return true;
  return account.groups.some((group) => user.groups.includes(group));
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

/**
 * The account a person's work goes through for a product they have not
 * connected themselves: the one a bot named when it is open to them,
 * else the first by name; null when none is.
 */
export function chooseAccount<T extends AccountAccess>(
  accounts: readonly T[],
  product: OrganizationAccountProduct,
  user: AccountUser,
  preferred: readonly string[] = [],
  connectorKey: string | null = null
): T | null {
  const open = accountsOpenTo(accounts, product, user, connectorKey);
  return open.find((account) => preferred.includes(account.id)) ?? open[0] ?? null;
}

/** Whether a tool that changes something may be offered through an account. */
export function ceilingAllowsChanges(ceiling: OrganizationAccountCeiling): boolean {
  return ceiling === 'write';
}

/** The one line a list shows for who an account is open to. */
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
