import type { KeyStatusView } from '@/lib/keys/shared';
import type { FlowFailure } from '@/lib/keys/browser/flows';

export interface KeySectionState {
  status: KeyStatusView;
  /** invariant: null until this device's store has been read: "Checking…". */
  deviceHasKey: boolean | null;
  busy: boolean;
  notice: string | null;
  failure: string | null;
  /** invariant: a new key from a rotation, shown until the person confirms it written down. */
  revealed: string | null;
  confirmRotate: boolean;
  typedCodes: Record<string, string>;
}

export function initKeySection(initial: KeyStatusView): KeySectionState {
  return {
    status: initial,
    deviceHasKey: null,
    busy: false,
    notice: null,
    failure: null,
    revealed: null,
    confirmRotate: false,
    typedCodes: {},
  };
}

export type FlowAnswer = { ok: true } | { ok: false; failure: FlowFailure };

export type KeySectionAction =
  /** invariant: `status` is null when GET /api/keys failed, and the last status stays. */
  | { type: 'refreshed'; status: KeyStatusView | null; deviceHasKey: boolean }
  /** invariant: a choice that needs the key, on a device without it: nothing is sent. */
  | { type: 'no-key'; need: 'extend' | 'share' }
  | { type: 'sent' }
  | { type: 'window-answered'; answer: FlowAnswer; days: number; now: number }
  | { type: 'pause-answered'; answer: FlowAnswer }
  | { type: 'rotate-asked' }
  | { type: 'rotate-kept' }
  | {
      type: 'rotate-answered';
      answer: { ok: true; shown: string } | { ok: false; failure: FlowFailure };
    }
  | { type: 'forgotten' }
  | { type: 'revealed-confirmed' }
  | { type: 'code-changed'; requestId: string; value: string }
  | { type: 'decision-answered'; answer: FlowAnswer };

const DAY_MS = 24 * 60 * 60_000;

export function whenText(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * why: an unconfirmed key service is the dialog's to confirm, so the words send the person there.
 */
export function sealFailureText(failure: FlowFailure): string {
  return failure.code === 'untrusted_instances'
    ? 'This browser has not confirmed the key service yet; reload the page and confirm its fingerprint in the dialog first.'
    : failure.error;
}

export function keySectionReducer(
  state: KeySectionState,
  action: KeySectionAction
): KeySectionState {
  switch (action.type) {
    case 'refreshed':
      return {
        ...state,
        status: action.status ?? state.status,
        deviceHasKey: action.deviceHasKey,
      };
    case 'no-key':
      return {
        ...state,
        busy: false,
        failure:
          action.need === 'extend'
            ? 'This device does not hold your key, so it cannot extend your bots.'
            : 'This device does not hold your key, so it cannot share it.',
      };
    case 'sent':
      return { ...state, busy: true, failure: null };
    case 'window-answered':
      if (!action.answer.ok)
        return { ...state, busy: false, failure: sealFailureText(action.answer.failure) };
      return {
        ...state,
        busy: false,
        notice: `Your bots can run until ${whenText(new Date(action.now + action.days * DAY_MS).toISOString())}. Signing in extends this.`,
      };
    case 'pause-answered':
      return action.answer.ok
        ? {
            ...state,
            busy: false,
            notice: 'Your bots are paused. They run again after your next sign-in.',
          }
        : { ...state, busy: false, failure: action.answer.failure.error };
    case 'rotate-asked':
      return { ...state, confirmRotate: true };
    case 'rotate-kept':
      return { ...state, confirmRotate: false };
    case 'rotate-answered':
      return action.answer.ok
        ? {
            ...state,
            busy: false,
            confirmRotate: false,
            revealed: action.answer.shown,
            notice: 'Your key was replaced. Every other device needs the new one.',
          }
        : {
            ...state,
            busy: false,
            confirmRotate: false,
            failure: sealFailureText(action.answer.failure),
          };
    case 'forgotten':
      return {
        ...state,
        notice:
          'This device no longer holds your key. Next time, type it or approve from another device.',
      };
    case 'revealed-confirmed':
      return { ...state, revealed: null };
    case 'code-changed':
      return { ...state, typedCodes: { ...state.typedCodes, [action.requestId]: action.value } };
    case 'decision-answered':
      return action.answer.ok
        ? { ...state, busy: false }
        : { ...state, busy: false, failure: action.answer.failure.error };
  }
}

/**
 * invariant: the agents may run unattended while a live instance holds the
 * automation delegation, until a time.
 */
export function automationOn(status: KeyStatusView): boolean {
  return status.automationInstances.length > 0 && status.automationUntil !== null;
}

export function automationText(status: KeyStatusView): string {
  return automationOn(status)
    ? `Your bots can run until ${whenText(status.automationUntil)}. Signing in extends this.`
    : 'Your bots are paused until your next sign-in.';
}

export function canChangeWindow(state: KeySectionState): boolean {
  return !state.busy && state.deviceHasKey !== false;
}

/** invariant: a rotation needs the key on this device, known to be there. */
export function canRotate(state: KeySectionState): boolean {
  return !state.busy && state.deviceHasKey === true;
}

export function codeFor(state: KeySectionState, requestId: string): string {
  return state.typedCodes[requestId] ?? '';
}

export function canApprove(state: KeySectionState, requestId: string): boolean {
  return canRotate(state) && codeFor(state, requestId).trim().length > 0;
}
