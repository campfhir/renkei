/**
 * invariant: nothing here imports from components/. The component
 * (key-guard.tsx) runs the WebCrypto and IndexedDB flows and dispatches
 * what each answered; everything decided from that is here.
 */

import type { KeyStatusView } from '@/lib/keys/shared';
import type { DeviceAsk, FlowFailure, UnknownInstance } from '@/lib/keys/browser/flows';

export type PendingDevice = KeyStatusView['pendingDevices'][number];

export type Banner =
  | { kind: 'none' }
  | { kind: 'write-down'; shown: string }
  | { kind: 'needs-key' }
  | { kind: 'passphrase' }
  | { kind: 'approve'; requests: PendingDevice[] }
  /**
   * invariant: a delegate instance this browser has not sealed to before:
   * its fingerprint is confirmed first.
   */
  | { kind: 'trust'; unknown: UnknownInstance[] }
  | { kind: 'unavailable' };

export interface KeyGuardState {
  banner: Banner;
  /**
   * invariant: the dialog the person put aside (the key is needed, but not
   * for this page). It shows as a banner with a way back until the moment
   * changes.
   */
  dismissed: Banner['kind'] | null;
  busy: boolean;
  failure: string | null;
  typed: string;
  passphrase: string;
  ask: DeviceAsk | null;
  /**
   * invariant: keyed by request id; what the person typed off each asking
   * device's screen.
   */
  typedCodes: Record<string, string>;
}

export const initialKeyGuard: KeyGuardState = {
  banner: { kind: 'none' },
  dismissed: null,
  busy: false,
  failure: null,
  typed: '',
  passphrase: '',
  ask: null,
  typedCodes: {},
};

export type FlowAnswer = { ok: true } | { ok: false; failure: FlowFailure };
/** invariant: `shown` is the key, to show once. */
export type EnrollAnswer = { ok: true; shown: string } | { ok: false; failure: FlowFailure };

export type KeyGuardAction =
  | { type: 'status-unavailable' }
  /**
   * invariant: a pre-enrollment key on a passphrase: the person must type
   * it once.
   */
  | { type: 'passphrase-needed' }
  | { type: 'enroll-answered'; answer: EnrollAnswer }
  | { type: 'delegate-answered'; answer: FlowAnswer }
  | {
      type: 'device-checked';
      pendingDevices: PendingDevice[];
      acknowledged: boolean;
      /**
       * invariant: the device's key in its written-down form, for a key
       * never confirmed written down.
       */
      shown: string;
    }
  | { type: 'device-without-key'; sessionDelegated: boolean }
  | { type: 'dismissed' }
  | { type: 'reopened' }
  | { type: 'typed-changed'; value: string }
  | { type: 'passphrase-changed'; value: string }
  | { type: 'code-changed'; requestId: string; value: string }
  /** invariant: the typed key does not even parse; nothing is sent. */
  | { type: 'typed-key-refused'; error: string }
  | { type: 'typed-key-sent' }
  | { type: 'typed-key-answered'; answer: FlowAnswer }
  | { type: 'ask-requested' }
  | { type: 'ask-refused'; error: string }
  | { type: 'ask-opened'; ask: DeviceAsk }
  | { type: 'ask-expired' }
  | { type: 'ask-declined' }
  | { type: 'ask-adopted'; answer: FlowAnswer }
  | { type: 'passphrase-sent' }
  | { type: 'passphrase-answered'; answer: EnrollAnswer }
  | { type: 'decision-sent' }
  | { type: 'approval-refused'; failure: FlowFailure }
  | { type: 'decision-done' }
  | { type: 'written-down' }
  | { type: 'trust-sent' }
  | { type: 'trust-confirmed' };

export function trustBannerFor(failure: FlowFailure): Banner | null {
  if (failure.code !== 'untrusted_instances' || !failure.unknown) return null;
  return { kind: 'trust', unknown: failure.unknown };
}

export function statusUsable(status: KeyStatusView | null): status is KeyStatusView {
  return status !== null && !status.unavailable;
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * why: signing in extends the automation window, so renew once half of it
 * has passed.
 */
export function renewDue(status: KeyStatusView, now: number): boolean {
  if (!status.automationUntil) return false;
  return new Date(status.automationUntil).getTime() - now < (status.automationDays * DAY_MS) / 2;
}

export type CheckStep =
  | { kind: 'passphrase' }
  | { kind: 'enroll' }
  | { kind: 'device'; delegate: boolean; renew: boolean }
  | { kind: 'no-device-key' };

export function checkStep(status: KeyStatusView, hasDeviceKey: boolean, now: number): CheckStep {
  if (!status.enrolled) {
    return status.legacy && status.legacyNeedsPassphrase
      ? { kind: 'passphrase' }
      : { kind: 'enroll' };
  }
  if (!hasDeviceKey) return { kind: 'no-device-key' };
  const delegate = !status.sessionDelegated;
  return { kind: 'device', delegate, renew: !delegate && renewDue(status, now) };
}

/**
 * why: a check stops at the re-seal's answer for a key service to confirm
 * first, or a device key that is not this account's any more (a rotation
 * elsewhere). Any other refusal leaves the check to look further.
 */
export function delegationStops(answer: FlowAnswer): boolean {
  if (answer.ok) return false;
  return trustBannerFor(answer.failure) !== null || answer.failure.code === 'wrong_key';
}

/**
 * why: a wrong code leaves the request listed for another try, unless too
 * many wrong codes closed it; anything else re-reads the list.
 */
export function approvalRechecks(failure: FlowFailure): boolean {
  return !(failure.code === 'wrong_code' && !/closed/.test(failure.error));
}

export function keyGuardReducer(state: KeyGuardState, action: KeyGuardAction): KeyGuardState {
  switch (action.type) {
    case 'status-unavailable':
      // invariant: the shown-once key stays until it is confirmed written
      // down.
      return state.banner.kind === 'write-down'
        ? state
        : { ...state, banner: { kind: 'unavailable' } };
    case 'passphrase-needed':
      return { ...state, banner: { kind: 'passphrase' } };
    case 'enroll-answered': {
      if (action.answer.ok)
        return { ...state, banner: { kind: 'write-down', shown: action.answer.shown } };
      const trust = trustBannerFor(action.answer.failure);
      if (trust) return { ...state, banner: trust };
      return { ...state, failure: action.answer.failure.error, banner: { kind: 'unavailable' } };
    }
    case 'delegate-answered': {
      if (action.answer.ok) return state;
      const trust = trustBannerFor(action.answer.failure);
      if (trust) return { ...state, banner: trust };
      if (action.answer.failure.code === 'wrong_key')
        return { ...state, banner: { kind: 'needs-key' } };
      return state;
    }
    case 'device-checked':
      if (action.pendingDevices.length > 0)
        return { ...state, banner: { kind: 'approve', requests: action.pendingDevices } };
      if (!action.acknowledged)
        return { ...state, banner: { kind: 'write-down', shown: action.shown } };
      return { ...state, banner: { kind: 'none' } };
    case 'device-without-key':
      // why: fine while this session is delegated (another browser did it).
      return {
        ...state,
        banner: action.sessionDelegated ? { kind: 'none' } : { kind: 'needs-key' },
      };
    case 'dismissed':
      // invariant: the shown-once key cannot be put aside, only confirmed
      // written down.
      return state.banner.kind === 'write-down'
        ? state
        : { ...state, dismissed: state.banner.kind };
    case 'reopened':
      return { ...state, dismissed: null };
    case 'typed-changed':
      return { ...state, typed: action.value };
    case 'passphrase-changed':
      return { ...state, passphrase: action.value };
    case 'code-changed':
      return { ...state, typedCodes: { ...state.typedCodes, [action.requestId]: action.value } };
    case 'typed-key-refused':
      return { ...state, failure: action.error };
    case 'typed-key-sent':
    case 'passphrase-sent':
    case 'decision-sent':
      return { ...state, busy: true, failure: null };
    case 'typed-key-answered': {
      const answered = { ...state, busy: false };
      if (action.answer.ok) return { ...answered, typed: '', banner: { kind: 'none' } };
      const trust = trustBannerFor(action.answer.failure);
      if (trust) return { ...answered, banner: trust };
      return { ...answered, failure: action.answer.failure.error };
    }
    case 'ask-requested':
      return { ...state, failure: null };
    case 'ask-refused':
      return { ...state, failure: action.error };
    case 'ask-opened':
      return { ...state, ask: action.ask };
    case 'ask-expired':
      return { ...state, ask: null, failure: 'The request expired; ask again.' };
    case 'ask-declined':
      return { ...state, ask: null, failure: 'The request was declined.' };
    case 'ask-adopted':
      return action.answer.ok
        ? { ...state, ask: null, banner: { kind: 'none' } }
        : { ...state, ask: null, failure: action.answer.failure.error };
    case 'passphrase-answered':
      return action.answer.ok
        ? {
            ...state,
            busy: false,
            passphrase: '',
            banner: { kind: 'write-down', shown: action.answer.shown },
          }
        : { ...state, busy: false, failure: action.answer.failure.error };
    case 'approval-refused':
      return { ...state, busy: false, failure: action.failure.error };
    case 'decision-done':
      return { ...state, busy: false };
    case 'written-down':
      return { ...state, banner: { kind: 'none' } };
    case 'trust-sent':
      return { ...state, busy: true };
    case 'trust-confirmed':
      return { ...state, busy: false, banner: { kind: 'none' }, dismissed: null };
  }
}

export function dialogOpen(state: KeyGuardState): boolean {
  return state.dismissed !== state.banner.kind;
}

export function canSubmitTypedKey(state: KeyGuardState): boolean {
  return !state.busy && state.typed.trim().length > 0;
}

export function canSubmitPassphrase(state: KeyGuardState): boolean {
  return !state.busy && state.passphrase.length > 0;
}

export function codeFor(state: KeyGuardState, requestId: string): string {
  return state.typedCodes[requestId] ?? '';
}

export function canApprove(state: KeyGuardState, requestId: string): boolean {
  return !state.busy && codeFor(state, requestId).trim().length > 0;
}
