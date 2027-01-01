/**
 * Choosing a password from an invite: a name, the username the password
 * is typed with (the invite's address to start, theirs to change), the
 * password, and the password again.
 */

import { passwordProblem, usernameProblem } from '@/lib/sign-in/password/rules';

export interface SetPasswordState {
  name: string;
  username: string;
  password: string;
  again: string;
  busy: boolean;
  error: string | null;
}

export type SetPasswordAction =
  | { type: 'nameChanged'; name: string }
  | { type: 'usernameChanged'; username: string }
  | { type: 'passwordChanged'; password: string }
  | { type: 'againChanged'; again: string }
  | { type: 'sent' }
  | { type: 'refused'; error: string };

export const init = (email: string): SetPasswordState => ({
  name: '',
  username: email,
  password: '',
  again: '',
  busy: false,
  error: null,
});

export function reducer(state: SetPasswordState, action: SetPasswordAction): SetPasswordState {
  switch (action.type) {
    case 'nameChanged':
      return { ...state, name: action.name };
    case 'usernameChanged':
      return { ...state, username: action.username, error: null };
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
 * refusal first, then the username's rule, then the password's own once
 * one is typed, then a second typing that differs.
 */
export function problem(state: SetPasswordState): string | null {
  if (state.error) return state.error;
  const name = usernameProblem(state.username);
  if (name) return name;
  if (state.password === '') return null;
  const rule = passwordProblem(state.password, state.username);
  if (rule) return rule;
  if (state.again !== '' && state.again !== state.password) return 'The two passwords differ.';
  return null;
}

export const canSubmit = (state: SetPasswordState): boolean =>
  !state.busy &&
  state.name.trim() !== '' &&
  usernameProblem(state.username) === null &&
  passwordProblem(state.password, state.username) === null &&
  state.again === state.password;

export const requestBody = (state: SetPasswordState, token: string) => ({
  token,
  name: state.name.trim(),
  username: state.username.trim(),
  password: state.password,
});
