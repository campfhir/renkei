/**
 * Preferences › Security, how you sign in: your logins, linking another,
 * your password, and the second step a password asks for.
 *
 * Two things cannot be removed, and their buttons are off: your only
 * login, and the last second step while you have a password. A first
 * password is offered to someone who signs in another way once they
 * have a second step.
 */

import { passwordProblem, usernameProblem } from '@/lib/sign-in/password/rules';

export interface Methods {
  /** `name` is what the login is called there: the account's address, or a password's username. */
  logins: { id: string; provider: string; name: string | null; lastUsedAt: string | null }[];
  password: boolean;
  totp: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  recoveryCodesLeft: number;
}

/** What is about to be removed, once the person says yes. */
export interface Removal {
  what: 'login' | 'passkey' | 'totp';
  id: string;
  label: string;
}

export type Dialog =
  | null
  | { kind: 'password'; current: string; next: string; again: string }
  | { kind: 'newPassword'; username: string; next: string; again: string }
  | { kind: 'totp'; secret: string; uri: string; code: string; copied: boolean }
  | { kind: 'codes'; codes: string[] }
  | ({ kind: 'remove' } & Removal);

export interface MethodsState {
  methods: Methods;
  dialog: Dialog;
  busy: boolean;
  /** Why the last change did not happen: shown in the open dialog, or above the cards. */
  error: string | null;
}

export type MethodsAction =
  | { type: 'passwordOpened' }
  /** `username` is a start, theirs to change: the account's address. */
  | { type: 'newPasswordOpened'; username: string }
  | { type: 'usernameTyped'; username: string }
  | { type: 'passwordTyped'; field: 'current' | 'next' | 'again'; value: string }
  | { type: 'removalAsked'; removal: Removal }
  | { type: 'totpStarted'; secret: string; uri: string }
  | { type: 'secretCopied' }
  | { type: 'codeTyped'; code: string }
  | { type: 'closed' }
  | { type: 'sent' }
  | { type: 'changed'; methods: Methods; recoveryCodes?: string[] }
  | { type: 'refused'; error: string };

export const init = (methods: Methods): MethodsState => ({
  methods,
  dialog: null,
  busy: false,
  error: null,
});

export function reducer(state: MethodsState, action: MethodsAction): MethodsState {
  switch (action.type) {
    case 'passwordOpened':
      return {
        ...state,
        dialog: { kind: 'password', current: '', next: '', again: '' },
        error: null,
      };
    case 'newPasswordOpened':
      return {
        ...state,
        dialog: { kind: 'newPassword', username: action.username, next: '', again: '' },
        error: null,
      };
    case 'usernameTyped':
      return state.dialog?.kind === 'newPassword'
        ? { ...state, dialog: { ...state.dialog, username: action.username }, error: null }
        : state;
    case 'passwordTyped':
      if (state.dialog?.kind === 'newPassword' && action.field !== 'current') {
        return { ...state, dialog: { ...state.dialog, [action.field]: action.value }, error: null };
      }
      return state.dialog?.kind === 'password'
        ? { ...state, dialog: { ...state.dialog, [action.field]: action.value }, error: null }
        : state;
    case 'removalAsked':
      return { ...state, dialog: { kind: 'remove', ...action.removal }, error: null };
    case 'totpStarted':
      return {
        ...state,
        busy: false,
        error: null,
        dialog: { kind: 'totp', secret: action.secret, uri: action.uri, code: '', copied: false },
      };
    case 'secretCopied':
      return state.dialog?.kind === 'totp'
        ? { ...state, dialog: { ...state.dialog, copied: true } }
        : state;
    case 'codeTyped':
      return state.dialog?.kind === 'totp'
        ? { ...state, dialog: { ...state.dialog, code: action.code } }
        : state;
    case 'closed':
      return state.busy ? state : { ...state, dialog: null, error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'changed':
      return {
        methods: action.methods,
        busy: false,
        error: null,
        // New recovery codes are shown once, in place of whatever was open.
        dialog: action.recoveryCodes ? { kind: 'codes', codes: action.recoveryCodes } : null,
      };
    case 'refused':
      return {
        ...state,
        busy: false,
        error: action.error,
        // A yes-or-no that was refused has nothing more to ask; a form stays to be corrected.
        dialog: state.dialog?.kind === 'remove' ? null : state.dialog,
      };
  }
}

/** Your only login stays. */
export const canRemoveLogin = (state: MethodsState): boolean => state.methods.logins.length > 1;

/** The last second step stays while there is a password beside it. */
export function canRemoveSecondStep(state: MethodsState): boolean {
  const { password, totp, passkeys } = state.methods;
  return !password || (totp ? 1 : 0) + passkeys.length > 1;
}

const secondSteps = (methods: Methods): number => (methods.totp ? 1 : 0) + methods.passkeys.length;

/** A first password, for someone with none, where passwords are offered and a second step is set up. */
export const canAddPassword = (state: MethodsState, offered: boolean): boolean =>
  offered && !state.methods.password && secondSteps(state.methods) > 0;

/** The second step is shown to whoever has a password, or could add one. */
export const showsSecondStep = (state: MethodsState, offered: boolean): boolean =>
  state.methods.password || offered;

export function canSaveNewPassword(state: MethodsState): boolean {
  const dialog = state.dialog;
  return (
    !state.busy &&
    dialog?.kind === 'newPassword' &&
    usernameProblem(dialog.username) === null &&
    passwordProblem(dialog.next, dialog.username) === null &&
    dialog.again === dialog.next
  );
}

export const newPasswordBody = (state: MethodsState) =>
  state.dialog?.kind === 'newPassword'
    ? { username: state.dialog.username.trim(), password: state.dialog.next }
    : null;

/**
 * What is wrong with what is typed so far, or null. A first password is
 * held to the username typed beside it, after the username's own rule; a
 * changed one to the username it already has.
 */
export function newPasswordProblem(state: MethodsState, username: string): string | null {
  const dialog = state.dialog;
  if (dialog?.kind !== 'password' && dialog?.kind !== 'newPassword') return null;
  if (dialog.kind === 'newPassword') {
    const name = usernameProblem(dialog.username);
    if (name) return name;
  }
  if (dialog.next === '') return null;
  const rule = passwordProblem(
    dialog.next,
    dialog.kind === 'newPassword' ? dialog.username : username
  );
  if (rule) return rule;
  const { next, again } = dialog;
  return again !== '' && again !== next ? 'The two passwords differ.' : null;
}

export function canChangePassword(state: MethodsState, username: string): boolean {
  const dialog = state.dialog;
  return (
    !state.busy &&
    dialog?.kind === 'password' &&
    dialog.current !== '' &&
    passwordProblem(dialog.next, username) === null &&
    dialog.again === dialog.next
  );
}

export const passwordBody = (state: MethodsState) =>
  state.dialog?.kind === 'password'
    ? { current: state.dialog.current, next: state.dialog.next }
    : null;

const digits = (code: string) => code.replace(/\s/g, '');

export const canConfirmTotp = (state: MethodsState): boolean =>
  !state.busy && state.dialog?.kind === 'totp' && /^\d{6}$/.test(digits(state.dialog.code));

export const totpBody = (state: MethodsState) =>
  state.dialog?.kind === 'totp' ? { totp: digits(state.dialog.code) } : null;

/** The route a removal is sent to. */
export function removalUrl(removal: Removal): string {
  const base = '/api/preferences/sign-in';
  if (removal.what === 'login') return `${base}/logins/${removal.id}`;
  if (removal.what === 'passkey') return `${base}/passkeys/${removal.id}`;
  return `${base}/totp`;
}

/** The secret as a person reads it off the screen: in fours. */
export const inFours = (secret: string): string => secret.replace(/(.{4})(?=.)/g, '$1 ');

/** What came of linking an account, as the page says it; null for nothing to say. */
export function linkNotice(
  result: string | undefined
): { tone: 'success' | 'error'; text: string } | null {
  switch (result) {
    case undefined:
      return null;
    case 'linked':
      return { tone: 'success', text: 'Account linked.' };
    case 'taken':
      return { tone: 'error', text: 'That account already belongs to someone else.' };
    case 'stale':
      return {
        tone: 'error',
        text: 'Linking needs a recent sign-in. Sign out, sign in again and retry.',
      };
    case 'cancelled':
      return { tone: 'error', text: 'Nothing was linked.' };
    default:
      return { tone: 'error', text: 'The account could not be linked.' };
  }
}
