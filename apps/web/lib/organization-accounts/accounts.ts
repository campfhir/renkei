/**
 * The organization's connector accounts, as an admin keeps them: add one,
 * say who may use it and what its ceiling is, and take it away
 * (./rules.ts says what those mean). The service account's sign-in itself
 * is the connect flow's (the authorize route beside the admin API, and
 * the OAuth callback), which records the grant on the row.
 *
 * What is checked here is what an admin can get wrong: a name, a ceiling,
 * and people who exist. A group is taken as typed — it takes effect when
 * somebody signs in carrying it, as a connector's audience does.
 */

import { listSalesforceConnectors } from '@/lib/salesforce-app';
import {
  getDataStore,
  type OrganizationAccountPatch,
  type OrganizationAccountRecord,
} from '@renkei/db';
import { delegateGrants } from '@renkei/delegate-client';
import {
  ATLASSIAN,
  ATLASSIAN_CONFLUENCE,
  ATLASSIAN_JSM,
  MICROSOFT,
  SALESFORCE,
} from '@renkei/provider-grants';
import { isRecord, isString } from '@renkei/guards';
import {
  CONNECTABLE_PRODUCTS,
  PRODUCT_LABELS,
  ceilingOf,
  productOf,
  signInFollowsCeiling,
  type OrganizationAccountCeiling,
  type OrganizationAccountProduct,
} from './rules';

/** The grant provider each product's service account signs in to. */
export const PROVIDER_OF_PRODUCT: Record<OrganizationAccountProduct, string> = {
  jira: ATLASSIAN,
  jsm: ATLASSIAN_JSM,
  confluence: ATLASSIAN_CONFLUENCE,
  salesforce: SALESFORCE,
  sharepoint: MICROSOFT,
};

/** What the pending row of a service account's sign-in carries in `connectorKey`. */
const PENDING_PREFIX = 'org-account:';

export function pendingKeyOf(accountId: string): string {
  return `${PENDING_PREFIX}${accountId}`;
}

/** The account a pending sign-in is for, or null when it is a person's own connect. */
export function accountIdOfPending(connectorKey: string | null): string | null {
  return connectorKey?.startsWith(PENDING_PREFIX)
    ? connectorKey.slice(PENDING_PREFIX.length) || null
    : null;
}

export const MAX_NAME_LENGTH = 80;

/** An account as the admin page shows it: the row, and who the service account signed in as. */
export interface OrganizationAccountView extends OrganizationAccountRecord {
  /** The service account's own name at the product, once signed in. */
  connectedAs: string | null;
}

export async function listOrganizationAccounts(): Promise<OrganizationAccountView[]> {
  const accounts = await getDataStore().organizationAccounts.list();
  const views: OrganizationAccountView[] = [];
  for (const account of accounts) views.push(await viewOf(account));
  return views;
}

/** An account with who its service account signed in as, for the page. */
async function viewOf(account: OrganizationAccountRecord): Promise<OrganizationAccountView> {
  const grant =
    account.provider && account.providerAccountId
      ? await getDataStore().providerGrants.find(account.provider, account.providerAccountId)
      : null;
  return { ...account, connectedAs: grant ? grant.displayName : null };
}

function stringsOf(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isString)) return null;
  return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
}

function nameOf(value: unknown): string | null {
  if (!isString(value)) return null;
  const name = value.trim();
  return name.length > 0 && name.length <= MAX_NAME_LENGTH ? name : null;
}

/** People the admin named who have never signed in here: a typo, most likely. */
async function unknownPeople(subjects: string[]): Promise<string[]> {
  if (subjects.length === 0) return [];
  const known = await getDataStore().identities.listBySubjects(subjects);
  const found = new Set(known.map((identity) => identity.subject));
  return subjects.filter((subject) => !found.has(subject));
}

export type AccountWrite<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

function refused<T>(status: number, error: string): AccountWrite<T> {
  return { ok: false, status, error };
}

function isUniqueViolation(error: unknown): boolean {
  return isRecord(error) && error.code === '23505';
}

/** Add an account, not yet signed in. */
export async function createOrganizationAccount(
  body: unknown,
  createdBy: string
): Promise<AccountWrite<OrganizationAccountView>> {
  if (!isRecord(body)) return refused(400, 'Send the account as JSON.');
  const product = productOf(body.product);
  if (!product)
    return refused(
      400,
      'Choose Jira, Jira Service Management, Confluence, Salesforce or SharePoint.'
    );
  if (!CONNECTABLE_PRODUCTS.includes(product)) {
    return refused(400, `${PRODUCT_LABELS[product]} accounts cannot be added yet.`);
  }
  const name = nameOf(body.name);
  if (!name) return refused(400, `Give the account a name of up to ${MAX_NAME_LENGTH} characters.`);
  const ceiling: OrganizationAccountCeiling = ceilingOf(body.ceiling) ?? 'read';
  const subjects = stringsOf(body.subjects);
  const roleIds = stringsOf(body.roleIds);
  if (!subjects || !roleIds) return refused(400, 'People and roles are lists.');
  if (!(await rolesExist(roleIds))) return refused(400, 'One of these roles is gone.');
  const connectorKey = isString(body.connectorKey) && body.connectorKey ? body.connectorKey : null;
  if (product === 'salesforce') {
    const orgs = await listSalesforceConnectors();
    if (!connectorKey || !orgs.some((org) => org.key === connectorKey)) {
      return refused(400, 'Choose which Salesforce org the account is in.');
    }
  }
  const strangers = await unknownPeople(subjects);
  if (strangers.length > 0) return refused(400, `Nobody here is known as ${strangers.join(', ')}.`);
  const store = getDataStore().organizationAccounts;
  try {
    const id = await store.create({
      product,
      connectorKey: product === 'salesforce' ? connectorKey : null,
      name,
      ceiling,
      subjects,
      roleIds,
      createdBy,
    });
    const created = await store.get(id);
    return created
      ? { ok: true, value: { ...created, connectedAs: null } }
      : refused(500, 'The account was not saved.');
  } catch (error) {
    if (isUniqueViolation(error))
      return refused(409, `There is already an account called ${name}.`);
    throw error;
  }
}

/** Whether every id names a role there is. */
async function rolesExist(roleIds: readonly string[]): Promise<boolean> {
  if (roleIds.length === 0) return true;
  const known = new Set((await getDataStore().roles.list()).map((role) => role.id));
  return roleIds.every((id) => known.has(id));
}

/** Change an account's name, ceiling, people or roles; what the body leaves out stays. */
export async function updateOrganizationAccount(
  id: string,
  body: unknown
): Promise<AccountWrite<OrganizationAccountView>> {
  if (!isRecord(body)) return refused(400, 'Send the changes as JSON.');
  const patch: OrganizationAccountPatch = {};
  if (body.name !== undefined) {
    const name = nameOf(body.name);
    if (!name)
      return refused(400, `Give the account a name of up to ${MAX_NAME_LENGTH} characters.`);
    patch.name = name;
  }
  if (body.ceiling !== undefined) {
    const ceiling = ceilingOf(body.ceiling);
    if (!ceiling) return refused(400, 'The ceiling is read only, or may make changes.');
    patch.ceiling = ceiling;
  }
  if (body.subjects !== undefined) {
    const subjects = stringsOf(body.subjects);
    if (!subjects) return refused(400, 'People are a list of names.');
    const strangers = await unknownPeople(subjects);
    if (strangers.length > 0)
      return refused(400, `Nobody here is known as ${strangers.join(', ')}.`);
    patch.subjects = subjects;
  }
  if (body.roleIds !== undefined) {
    const roleIds = stringsOf(body.roleIds);
    if (!roleIds) return refused(400, 'Roles are a list.');
    if (!(await rolesExist(roleIds))) return refused(400, 'One of these roles is gone.');
    patch.roleIds = roleIds;
  }
  const store = getDataStore().organizationAccounts;
  const before = patch.ceiling ? await store.get(id) : null;
  try {
    if (!(await store.update(id, patch))) return refused(404, 'There is no such account.');
  } catch (error) {
    if (isUniqueViolation(error))
      return refused(409, 'There is already an account with that name.');
    throw error;
  }
  if (before && signInFollowsCeiling(before.product) && before.ceiling !== patch.ceiling) {
    await signOut(before);
  }
  const updated = await store.get(id);
  return updated
    ? { ok: true, value: await viewOf(updated) }
    : refused(404, 'There is no such account.');
}

/**
 * Take the service account's sign-in off an account: the row first, then
 * the grant itself unless another account of ours is the same service
 * account. Whether the grant was revoked.
 */
async function signOut(account: OrganizationAccountRecord): Promise<boolean> {
  if (!account.provider || !account.providerAccountId) return false;
  const store = getDataStore().organizationAccounts;
  await store.setGrant(account.id, null, null);
  const others = await store.list();
  const shared = others.some(
    (other) =>
      other.id !== account.id &&
      other.provider === account.provider &&
      other.providerAccountId === account.providerAccountId
  );
  if (shared) return false;
  const revoked = await delegateGrants().revoke({
    provider: account.provider,
    accountId: account.providerAccountId,
  });
  return revoked.ok;
}

/**
 * Take an account away. Its service account's sign-in goes with it —
 * unless another account of ours is the same service account (the same
 * sign-in under a different ceiling), which keeps it.
 */
export async function removeOrganizationAccount(
  id: string
): Promise<AccountWrite<{ account: OrganizationAccountRecord; signedOut: boolean }>> {
  const store = getDataStore().organizationAccounts;
  const account = await store.get(id);
  if (!account) return refused(404, 'There is no such account.');
  await store.delete(id);
  return { ok: true, value: { account, signedOut: await signOut(account) } };
}
