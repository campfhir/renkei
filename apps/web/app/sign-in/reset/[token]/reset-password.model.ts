/**
 * Choosing a new password from a reset link: the password, and the
 * password again. The username is the link's and is not typed.
 */

import { passwordProblem } from '@/lib/sign-in/password/rules';

export interface ResetPasswordState {
  password: string;
  again: string;
  busy: boolean;
  error: string | null;
}

export type ResetPasswordAction =
  | { type: 'passwordChanged'; password: string }
  | { type: 'againChanged'; again: string }
  | { type: 'sent' }
  | { type: 'refused'; error: string };

export const init = (): ResetPasswordState => ({
  password: '',
  again: '',
  busy: false,
  error: null,
});

export function reducer(
  state: ResetPasswordState,
  action: ResetPasswordAction
): ResetPasswordState {
  switch (action.type) {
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

/** The server's refusal first, then the password's own rule, then a second typing that differs. */
export function problem(state: ResetPasswordState, username: string): string | null {
  if (state.error) return state.error;
  if (state.password === '') return null;
  const rule = passwordProblem(state.password, username);
  if (rule) return rule;
  if (state.again !== '' && state.again !== state.password) return 'The two passwords differ.';
  return null;
}

export const canSubmit = (state: ResetPasswordState, username: string): boolean =>
  !state.busy &&
  passwordProblem(state.password, username) === null &&
  state.again === state.password;

export const requestBody = (state: ResetPasswordState, token: string) => ({
  token,
  password: state.password,
});
