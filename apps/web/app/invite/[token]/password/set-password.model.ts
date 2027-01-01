/**
 * Choosing a password from an invite: a name, the password, and the
 * password again. The address is the invite's and is not typed.
 */

import { passwordProblem } from '@/lib/sign-in/password/rules';

export interface SetPasswordState {
  name: string;
  password: string;
  again: string;
  busy: boolean;
  error: string | null;
}

export type SetPasswordAction =
  | { type: 'nameChanged'; name: string }
  | { type: 'passwordChanged'; password: string }
  | { type: 'againChanged'; again: string }
  | { type: 'sent' }
  | { type: 'refused'; error: string };

export const init = (): SetPasswordState => ({
  name: '',
  password: '',
  again: '',
  busy: false,
  error: null,
});

export function reducer(state: SetPasswordState, action: SetPasswordAction): SetPasswordState {
  switch (action.type) {
    case 'nameChanged':
      return { ...state, name: action.name };
    case 'passwordChanged':
      return { ...state, password: action.password, error: null };
    case 'againChanged':
      return { ...state, again: action.again, error: null };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'refused':
      return { ...state, busy: false, error: action.error };
  }
}

/**
 * What is wrong with what was typed so far, or null: the server's
 * refusal first, then the password's own rule once one is typed, then a
 * second typing that differs.
 */
export function problem(state: SetPasswordState, email: string): string | null {
  if (state.error) return state.error;
  if (state.password === '') return null;
  const rule = passwordProblem(state.password, email);
  if (rule) return rule;
  if (state.again !== '' && state.again !== state.password) return 'The two passwords differ.';
  return null;
}

export const canSubmit = (state: SetPasswordState, email: string): boolean =>
  !state.busy &&
  state.name.trim() !== '' &&
  passwordProblem(state.password, email) === null &&
  state.again === state.password;

export const requestBody = (state: SetPasswordState, token: string) => ({
  token,
  name: state.name.trim(),
  password: state.password,
});
