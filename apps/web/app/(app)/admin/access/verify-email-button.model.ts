/**
 * Access › Mark verified: an administrator says a person's email is
 * theirs, for someone who cannot be mailed a code. One press; the badge
 * beside the person's name is what stays.
 */

export interface VerifyState {
  busy: boolean;
  done: boolean;
  error: string | null;
}

export type VerifyAction =
  { type: 'sent' } | { type: 'verified' } | { type: 'refused'; error: string };

export const init = (): VerifyState => ({ busy: false, done: false, error: null });

export function reducer(state: VerifyState, action: VerifyAction): VerifyState {
  switch (action.type) {
    case 'sent':
      return { busy: true, done: false, error: null };
    case 'verified':
      return { busy: false, done: true, error: null };
    case 'refused':
      return { busy: false, done: false, error: action.error };
  }
}

/** Shown for someone whose address is not verified, until this press verifies it. */
export const showsUnverified = (state: VerifyState): boolean => !state.done;

export const verifyUrl = (subject: string): string =>
  `/api/admin/access/${encodeURIComponent(subject)}/verify-email`;
