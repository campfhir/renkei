/**
 * The second step of a password sign-in: a passkey, a code from an
 * authenticator app, or a recovery code. The person is offered what they
 * have set up, a passkey first, and a recovery code always.
 */

export type Method = 'passkey' | 'totp' | 'recovery';

export interface Available {
  totp: boolean;
  passkeys: boolean;
}

export interface SecondStepState {
  method: Method;
  code: string;
  busy: boolean;
  error: string | null;
  /** The attempt ended: the password is asked for again. */
  over: boolean;
}

export type SecondStepAction =
  | { type: 'methodChosen'; method: Method }
  | { type: 'codeChanged'; code: string }
  | { type: 'sent' }
  | { type: 'refused'; error: string; over: boolean };

/** What the person may answer with, in the order it is offered. */
export function methodsOf(available: Available): Method[] {
  return [
    ...(available.passkeys ? (['passkey'] as const) : []),
    ...(available.totp ? (['totp'] as const) : []),
    'recovery',
  ];
}

export const init = (available: Available): SecondStepState => ({
  method: methodsOf(available)[0],
  code: '',
  busy: false,
  error: null,
  over: false,
});

export function reducer(state: SecondStepState, action: SecondStepAction): SecondStepState {
  switch (action.type) {
    case 'methodChosen':
      return { ...state, method: action.method, code: '', error: null };
    case 'codeChanged':
      return { ...state, code: action.code };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'refused':
      return { ...state, code: '', busy: false, error: action.error, over: action.over };
  }
}

const digits = (code: string) => code.replace(/\s/g, '');
const letters = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Whether the code typed is whole: six digits from an app, ten characters of a recovery code. */
export function canVerify(state: SecondStepState): boolean {
  if (state.busy || state.over) return false;
  if (state.method === 'totp') return /^\d{6}$/.test(digits(state.code));
  if (state.method === 'recovery') return letters(state.code).length === 10;
  return true;
}

/** What a typed code is sent as. A passkey's answer is the browser's, not this form's. */
export function codeBody(state: SecondStepState): { totp: string } | { recovery: string } | null {
  if (state.method === 'totp') return { totp: digits(state.code) };
  if (state.method === 'recovery') return { recovery: state.code.trim() };
  return null;
}

export const METHOD_LABEL: Record<Method, string> = {
  passkey: 'Passkey',
  totp: 'Authenticator app',
  recovery: 'Recovery code',
};
