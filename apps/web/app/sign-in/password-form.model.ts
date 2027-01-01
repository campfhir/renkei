/**
 * The address-and-password form on the sign-in page. A right pair goes on
 * to the second step; a wrong one keeps the address and clears the
 * password.
 */

export interface PasswordFormState {
  email: string;
  password: string;
  busy: boolean;
  error: string | null;
}

export type PasswordFormAction =
  | { type: 'emailChanged'; email: string }
  | { type: 'passwordChanged'; password: string }
  | { type: 'sent' }
  | { type: 'refused'; error: string };

export const init = (): PasswordFormState => ({
  email: '',
  password: '',
  busy: false,
  error: null,
});

export function reducer(state: PasswordFormState, action: PasswordFormAction): PasswordFormState {
  switch (action.type) {
    case 'emailChanged':
      return { ...state, email: action.email };
    case 'passwordChanged':
      return { ...state, password: action.password };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'refused':
      return { ...state, password: '', busy: false, error: action.error };
  }
}

export const canSubmit = (state: PasswordFormState): boolean =>
  !state.busy && state.email.trim() !== '' && state.password !== '';

export function requestBody(state: PasswordFormState, redirect: string | undefined) {
  return {
    email: state.email.trim(),
    password: state.password,
    ...(redirect ? { redirect } : {}),
  };
}
