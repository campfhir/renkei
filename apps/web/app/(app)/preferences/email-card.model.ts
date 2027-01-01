/**
 * Preferences › Profile, your email: whether it is verified, and proving
 * it with a code mailed to it. The address starts as the one the account
 * has and is theirs to change before the code is sent.
 */

export interface EmailStatus {
  email: string;
  verified: boolean;
  /** Whether a code can be mailed at all. */
  canSend: boolean;
}

/** The dialog: closed, asking which address, or waiting for the code mailed to it. */
export type EmailStep =
  null | { kind: 'address'; email: string } | { kind: 'code'; email: string; code: string };

export interface EmailState {
  status: EmailStatus;
  step: EmailStep;
  busy: boolean;
  error: string | null;
}

export type EmailAction =
  | { type: 'opened' }
  | { type: 'emailTyped'; email: string }
  | { type: 'codeTyped'; code: string }
  | { type: 'sending' }
  | { type: 'sent' }
  | { type: 'verified'; status: EmailStatus }
  | { type: 'refused'; error: string }
  | { type: 'backToAddress' }
  | { type: 'closed' };

export const init = (status: EmailStatus): EmailState => ({
  status,
  step: null,
  busy: false,
  error: null,
});

export function reducer(state: EmailState, action: EmailAction): EmailState {
  switch (action.type) {
    case 'opened':
      return { ...state, step: { kind: 'address', email: state.status.email }, error: null };
    case 'emailTyped':
      return state.step?.kind === 'address'
        ? { ...state, step: { kind: 'address', email: action.email }, error: null }
        : state;
    case 'codeTyped':
      return state.step?.kind === 'code'
        ? { ...state, step: { ...state.step, code: action.code }, error: null }
        : state;
    case 'sending':
      return { ...state, busy: true, error: null };
    case 'sent':
      return state.step
        ? {
            ...state,
            busy: false,
            step: { kind: 'code', email: state.step.email.trim(), code: '' },
          }
        : state;
    case 'verified':
      return { status: action.status, step: null, busy: false, error: null };
    case 'refused':
      return { ...state, busy: false, error: action.error };
    case 'backToAddress':
      return state.step && !state.busy
        ? { ...state, step: { kind: 'address', email: state.step.email }, error: null }
        : state;
    case 'closed':
      return state.busy ? state : { ...state, step: null, error: null };
  }
}

const LOOKS_LIKE_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = (code: string) => code.replace(/\s/g, '');

/** Verify is offered for an unverified address, where a code can be mailed. */
export const canVerify = (state: EmailState): boolean =>
  !state.status.verified && state.status.canSend;

export const canSendCode = (state: EmailState): boolean =>
  !state.busy && state.step?.kind === 'address' && LOOKS_LIKE_ADDRESS.test(state.step.email.trim());

export const sendBody = (state: EmailState) =>
  state.step?.kind === 'address' ? { email: state.step.email.trim() } : null;

export const canConfirm = (state: EmailState): boolean =>
  !state.busy && state.step?.kind === 'code' && /^\d{6}$/.test(digits(state.step.code));

export const confirmBody = (state: EmailState) =>
  state.step?.kind === 'code' ? { code: digits(state.step.code) } : null;
