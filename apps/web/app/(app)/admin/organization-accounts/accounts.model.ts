/**
 * The admin's page of the organization's connector accounts: the list,
 * and the dialog that adds one or changes one.
 *
 * An account is a service account signed in for the organization, for
 * bots (and people) who have not connected the product themselves. The
 * admin gives it a name, says what it is the most anything may do through
 * it, and who may use it; then signs the service account in.
 *
 * The rules:
 * - A new account starts as the careful one: read only, open to nobody.
 * - The product is chosen when the account is added and never changes:
 *   another product is another account.
 * - Save is off until the account has a name, and while a request is out.
 * - An account nobody may use is allowed, and the list says so: it is
 *   how an admin sets one up before opening it.
 * - A saved account that is not signed in yet says so on its row, where
 *   the press to sign it in is. Signing in leaves the page for the
 *   product's own consent screen.
 * - A refused save keeps the dialog as it was and says why; a refused
 *   removal keeps the row.
 * - Removing asks first, by name: bots using the account lose it at once.
 *
 * Pure: the component makes the calls.
 */

import {
  CONNECTABLE_PRODUCTS,
  PRODUCT_LABELS,
  audienceLine,
  type OrganizationAccountCeiling,
  type OrganizationAccountProduct,
} from '@/lib/organization-accounts/rules';

/** One account, as the server gives it (lib/organization-accounts/accounts.ts). */
export interface Account {
  id: string;
  product: OrganizationAccountProduct;
  name: string;
  ceiling: OrganizationAccountCeiling;
  subjects: string[];
  groups: string[];
  /** The service account's own name at the product; null until it is signed in. */
  connectedAs: string | null;
}

/** A person of the organization, for the picker and for naming who is on a list. */
export interface Person {
  subject: string;
  email: string;
  displayName: string | null;
}

export interface DialogState {
  /** The account being changed; null while adding one. */
  editing: string | null;
  product: OrganizationAccountProduct;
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
  /** The account the admin was asked about removing; null when none. */
  removing: string | null;
  /** The account whose removal is out. */
  removeSent: string | null;
  error: string | null;
}

export type Action =
  | { type: 'addOpened' }
  | { type: 'changeOpened'; accountId: string }
  | { type: 'dialogClosed' }
  | { type: 'productPicked'; product: OrganizationAccountProduct }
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
      return state.dialog?.editing ? state : inDialog(state, { product: action.product });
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

/* ───────────────────────── What the screen derives ───────────────────────── */

export function canSave(dialog: DialogState): boolean {
  return dialog.name.trim().length > 0 && !dialog.saving;
}

export function dialogWords(dialog: DialogState): { title: string; save: string } {
  return dialog.editing
    ? { title: 'Change account', save: dialog.saving ? 'Saving…' : 'Save' }
    : { title: 'Add an organization account', save: dialog.saving ? 'Adding…' : 'Add account' };
}

/** The request Save sends: a new account, or the changes to one. */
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
        body: { product: dialog.product, ...fields },
      };
}

/** Where the press to sign an account's service account in sends the browser. */
export function signInHref(accountId: string): string {
  return `/api/admin/organization-accounts/${accountId}/authorize`;
}

export function personLabel(person: Person): string {
  return person.displayName ?? person.email;
}

/** The line under an account's name: its product, its ceiling, and who it is open to. */
export function accountLine(account: Account, people: readonly Person[]): string {
  const names = new Map(people.map((person) => [person.subject, personLabel(person)]));
  const ceiling = account.ceiling === 'write' ? 'May make changes' : 'Read only';
  const audience = audienceLine(account, (subject) => names.get(subject) ?? subject);
  return `${PRODUCT_LABELS[account.product]} · ${ceiling} · ${audience}`;
}

/** The accounts under the name of each product that has any, in the page's order. */
export function accountsByProduct(
  state: State
): { product: OrganizationAccountProduct; label: string; accounts: Account[] }[] {
  return CONNECTABLE_PRODUCTS.map((product) => ({
    product,
    label: PRODUCT_LABELS[product],
    accounts: state.accounts.filter((account) => account.product === product),
  })).filter((group) => group.accounts.length > 0);
}

/** The account the admin is being asked about removing. */
export function removalAsked(state: State): Account | null {
  return state.accounts.find((account) => account.id === state.removing) ?? null;
}

/**
 * What the page says when the product sent the admin back without
 * signing the service account in (`?problem=` from the callback).
 */
export function problemText(problem: string | null): string | null {
  switch (problem) {
    case null:
    case '':
      return null;
    case 'personal-account':
      return 'You were signed in to Atlassian as an account that is already connected as someone’s own, so nothing was saved. Sign out of Atlassian, or use a private window, and sign in as the service account.';
    case 'no-site':
      return 'The service account does not reach any site of this product, so nothing was saved.';
    case 'no-identity':
      return 'The product did not say which account signed in, so nothing was saved. Try again.';
    default:
      return 'The sign-in could not be saved. Try again; if it keeps happening, an admin needs to have signed in to Renkei recently.';
  }
}
