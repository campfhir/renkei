/**
 * The switch that lets people sign in with a password Renkei keeps. It
 * saves as it is pressed; a save that fails puts it back and says why.
 */

export interface PasswordSwitchState {
  enabled: boolean;
  busy: boolean;
  error: string | null;
}

export type PasswordSwitchAction =
  { type: 'switched'; enabled: boolean } | { type: 'saved' } | { type: 'failed'; error: string };

export const init = (enabled: boolean): PasswordSwitchState => ({
  enabled,
  busy: false,
  error: null,
});

export function reducer(
  state: PasswordSwitchState,
  action: PasswordSwitchAction
): PasswordSwitchState {
  switch (action.type) {
    case 'switched':
      return state.busy ? state : { enabled: action.enabled, busy: true, error: null };
    case 'saved':
      return { ...state, busy: false };
    case 'failed':
      return { enabled: !state.enabled, busy: false, error: action.error };
  }
}

export const saveBody = (enabled: boolean) => ({ provider: 'password', enabled });
