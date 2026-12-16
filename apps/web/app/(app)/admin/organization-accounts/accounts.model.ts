/**
 * invariant: an account is a service account signed in for the organization,
 * for bots (and people) who have not connected the product themselves. A new
 * one starts read only and open to nobody. Its product is chosen when it is
 * added and never changes: another product is another account.
 *
 * why: an account nobody may use is allowed, because that is how an admin
 * sets one up before opening it. Removing asks first, by name, because bots
 * using the account lose it at once.
 */

import {
  CONNECTABLE_PRODUCTS,
  PRODUCT_LABELS,
  audienceLine,
  signInFollowsCeiling,
  type OrganizationAccountCeiling,
  type OrganizationAccountProduct,
} from '@/lib/organization-accounts/rules';

export interface Account {
  id: string;
  product: OrganizationAccountProduct;
  /** invariant: the Salesforce org it is an account of; null for the other products. */
  connectorKey: string | null;
  name: string;
  ceiling: OrganizationAccountCeiling;
  subjects: string[];
  groups: string[];
  /** invariant: the service account's own name at the product; null until it is signed in. */
  connectedAs: string | null;
}

export interface SalesforceOrgChoice {
  key: string;
  name: string;
}

export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

export interface DialogState {
  /** invariant: the account being changed; null while adding one. */
  editing: string | null;
  product: OrganizationAccountProduct;
  /**
   * invariant: the Salesforce org picked, by key; empty until one is, and for
   * the other products.
   */
  org: string;
  name: string;
  ceiling: OrganizationAccountCeiling;
  subjects: string[];
  groups: string[];
  saving: boolean;
  error: string | null;
}

export interface State {
  accounts: Account[];
  dialog: DialogState | null;
  /** invariant: the account the admin was asked about removing; null when none. */
  removing: string | null;
  /** invariant: the account whose removal is out. */
  removeSent: string | null;
  error: string | null;
}

export type Action =
  | { type: 'addOpened' }
  | { type: 'changeOpened'; accountId: string }
  | { type: 'dialogClosed' }
  | { type: 'productPicked'; product: OrganizationAccountProduct }
  | { type: 'orgPicked'; org: string }
  | { type: 'nameTyped'; name: string }
  | { type: 'ceilingPicked'; ceiling: OrganizationAccountCeiling }
  | { type: 'peoplePicked'; subjects: string[] }
  | { type: 'groupsPicked'; groups: string[] }
  | { type: 'saveSent' }
  | { type: 'saveAnswered'; account: Account | null; error: string | null }
  | { type: 'removeAsked'; accountId: string }
  | { type: 'removeDropped' }
  | { type: 'removeSent' }
  | { type: 'removeAnswered'; accountId: string; error: string | null };

export function init(accounts: Account[]): State {
  return { accounts, dialog: null, removing: null, removeSent: null, error: null };
}

function byProductThenName(a: Account, b: Account): number {
  return (
    CONNECTABLE_PRODUCTS.indexOf(a.product) - CONNECTABLE_PRODUCTS.indexOf(b.product) ||
    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  );
}

function inDialog(state: State, change: Partial<DialogState>): State {
  return state.dialog ? { ...state, dialog: { ...state.dialog, ...change } } : state;
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'addOpened':
      return {
        ...state,
        error: null,
        dialog: {
          editing: null,
          product: CONNECTABLE_PRODUCTS[0],
          org: '',
          name: '',
          ceiling: 'read',
          subjects: [],
          groups: [],
          saving: false,
          error: null,
        },
      };
    case 'changeOpened': {
      const account = state.accounts.find((one) => one.id === action.accountId);
      if (!account) return state;
      return {
        ...state,
        error: null,
        dialog: {
          editing: account.id,
          product: account.product,
          org: account.connectorKey ?? '',
          name: account.name,
          ceiling: account.ceiling,
          subjects: account.subjects,
          groups: account.groups,
          saving: false,
          error: null,
        },
      };
    }
    case 'dialogClosed':
      return state.dialog?.saving ? state : { ...state, dialog: null };
    case 'productPicked':
      return state.dialog?.editing ? state : inDialog(state, { product: action.product, org: '' });
    case 'orgPicked':
      return state.dialog?.editing ? state : inDialog(state, { org: action.org });
    case 'nameTyped':
      return inDialog(state, { name: action.name });
    case 'ceilingPicked':
      return inDialog(state, { ceiling: action.ceiling });
    case 'peoplePicked':
      return inDialog(state, { subjects: action.subjects });
    case 'groupsPicked':
      return inDialog(state, { groups: action.groups });
    case 'saveSent':
      return inDialog(state, { saving: true, error: null });
    case 'saveAnswered': {
      if (!state.dialog) return state;
      const saved = action.account;
      if (action.error !== null || !saved) {
        return inDialog(state, {
          saving: false,
          error: action.error ?? 'The account was not saved.',
        });
      }
      const rest = state.accounts.filter((one) => one.id !== saved.id);
      return { ...state, dialog: null, accounts: [...rest, saved].sort(byProductThenName) };
    }
    case 'removeAsked':
      return { ...state, removing: action.accountId, error: null };
    case 'removeDropped':
      return state.removeSent ? state : { ...state, removing: null };
    case 'removeSent':
      return { ...state, removeSent: state.removing };
    case 'removeAnswered':
      if (action.error !== null) {
        return { ...state, removing: null, removeSent: null, error: action.error };
      }
      return {
        ...state,
        removing: null,
        removeSent: null,
        accounts: state.accounts.filter((one) => one.id !== action.accountId),
      };
  }
}

export function canSave(dialog: DialogState): boolean {
  if (dialog.product === 'salesforce' && !dialog.org) return false;
  return dialog.name.trim().length > 0 && !dialog.saving;
}

/**
 * why: a SharePoint account's sign-in asks Microsoft for no more than its
 * ceiling allows, so a new ceiling needs a new sign-in
 * (lib/organization-accounts/accounts.ts), and the dialog says so before the
 * save signs the account out.
 */
export function ceilingChangeNote(state: State): string | null {
  const dialog = state.dialog;
  if (!dialog?.editing) return null;
  const account = state.accounts.find((one) => one.id === dialog.editing);
  if (!account || !signInFollowsCeiling(account.product) || !account.connectedAs) return null;
  if (account.ceiling === dialog.ceiling) return null;
  return `Saving signs out ${account.connectedAs}: sign the service account in again afterwards, so that Microsoft grants it ${
    dialog.ceiling === 'read' ? 'reading alone' : 'changes too'
  }.`;
}

/** invariant: Salesforce is offered only when there is an org to be an account of. */
export function productChoices(
  orgs: readonly SalesforceOrgChoice[]
): { value: OrganizationAccountProduct; label: string }[] {
  return CONNECTABLE_PRODUCTS.filter((product) => product !== 'salesforce' || orgs.length > 0).map(
    (product) => ({ value: product, label: PRODUCT_LABELS[product] })
  );
}

export function dialogWords(dialog: DialogState): { title: string; save: string } {
  return dialog.editing
    ? { title: 'Change account', save: dialog.saving ? 'Saving…' : 'Save' }
    : { title: 'Add an organization account', save: dialog.saving ? 'Adding…' : 'Add account' };
}

export function requestOf(dialog: DialogState): {
  url: string;
  method: 'POST' | 'PATCH';
  body: Record<string, unknown>;
} {
  const fields = {
    name: dialog.name.trim(),
    ceiling: dialog.ceiling,
    subjects: dialog.subjects,
    groups: dialog.groups,
  };
  return dialog.editing
    ? { url: `/api/admin/organization-accounts/${dialog.editing}`, method: 'PATCH', body: fields }
    : {
        url: '/api/admin/organization-accounts',
        method: 'POST',
        body: {
          product: dialog.product,
          ...(dialog.product === 'salesforce' ? { connectorKey: dialog.org } : {}),
          ...fields,
        },
      };
}

export function signInHref(accountId: string): string {
  return `/api/admin/organization-accounts/${accountId}/authorize`;
}

export function personLabel(person: Person): string {
  return person.displayName ?? person.email;
}

export function accountLine(
  account: Account,
  people: readonly Person[],
  orgs: readonly SalesforceOrgChoice[] = []
): string {
  const names = new Map(people.map((person) => [person.subject, personLabel(person)]));
  const ceiling = account.ceiling === 'write' ? 'May make changes' : 'Read only';
  const audience = audienceLine(account, (subject) => names.get(subject) ?? subject);
  const org = orgs.find((one) => one.key === account.connectorKey)?.name ?? account.connectorKey;
  const product = `${PRODUCT_LABELS[account.product]}${org ? ` ${org}` : ''}`;
  return `${product} · ${ceiling} · ${audience}`;
}

export function accountsByProduct(
  state: State
): { product: OrganizationAccountProduct; label: string; accounts: Account[] }[] {
  return CONNECTABLE_PRODUCTS.map((product) => ({
    product,
    label: PRODUCT_LABELS[product],
    accounts: state.accounts.filter((account) => account.product === product),
  })).filter((group) => group.accounts.length > 0);
}

export function removalAsked(state: State): Account | null {
  return state.accounts.find((account) => account.id === state.removing) ?? null;
}

export function problemText(problem: string | null): string | null {
  switch (problem) {
    case null:
    case '':
      return null;
    case 'personal-account':
      return 'You were signed in to the product as an account that is already connected as someone’s own, so nothing was saved. Sign out of it there, or use a private window, and sign in as the service account.';
    case 'other-org':
      return 'That Salesforce login belongs to a different org than the account is for, so nothing was saved.';
    case 'no-site':
      return 'The service account does not reach any site of this product, so nothing was saved.';
    case 'no-identity':
      return 'The product did not say which account signed in, so nothing was saved. Try again.';
    default:
      return 'The sign-in could not be saved. Try again; if it keeps happening, an admin needs to have signed in to Renkei recently.';
  }
}
