/**
 * Access › Reset second step: an administrator clears the app, passkeys
 * and recovery codes of someone who lost them, after saying yes once.
 */

export interface ResetState {
  asking: boolean;
  busy: boolean;
  outcome: { kind: 'ok' | 'error'; text: string } | null;
}

export type ResetAction =
  | { type: 'asked' }
  | { type: 'cancelled' }
  | { type: 'sent' }
  | { type: 'reset' }
  | { type: 'refused'; error: string };

export const init = (): ResetState => ({ asking: false, busy: false, outcome: null });

export function reducer(state: ResetState, action: ResetAction): ResetState {
  switch (action.type) {
    case 'asked':
      return { asking: true, busy: false, outcome: null };
    case 'cancelled':
      return state.busy ? state : { ...state, asking: false };
    case 'sent':
      return { ...state, busy: true };
    case 'reset':
      return { asking: false, busy: false, outcome: { kind: 'ok', text: 'Reset' } };
    case 'refused':
      return { asking: false, busy: false, outcome: { kind: 'error', text: action.error } };
  }
}

/** Offered for another person who signs in with a password: there is nothing to reset otherwise. */
export const resetOffered = (subject: string, viewer: string, hasPassword: boolean): boolean =>
  subject !== viewer && hasPassword;

export const resetUrl = (subject: string): string =>
  `/api/admin/access/${encodeURIComponent(subject)}/reset-second-step`;
