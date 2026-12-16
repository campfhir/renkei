export interface AskingMachine {
  label: string;
  /** invariant: the machine's key code, as its terminal shows it. */
  code: string;
  /** invariant: base64; what the person's key is sealed to. */
  publicKey: string;
  askedAt: string;
}

export type SignInPhase =
  | 'loading'
  | 'waiting'
  | 'accepting'
  | 'accepted'
  | 'denied'
  /** invariant: expired, answered elsewhere, or never there. */
  | 'gone';

export interface SignInState {
  phase: SignInPhase;
  machine: AskingMachine | null;
  /** invariant: this browser holds the person's user key, which accepting hands on. */
  holdsKey: boolean;
  /** invariant: why the last press did nothing. */
  error: string | null;
  /**
   * invariant: the code to type into the machine's terminal, once accepted. A
   * machine the browser cannot be sent back to is told this way.
   */
  code: string | null;
}

export type SignInAction =
  | {
      type: 'loaded';
      state: 'waiting' | 'accepted' | 'denied' | 'expired';
      machine: AskingMachine;
      holdsKey: boolean;
    }
  | { type: 'missing' }
  | { type: 'accept-pressed' }
  /**
   * invariant: `code` when the machine has to be typed its answer; null when
   * the browser is sent to it.
   */
  | { type: 'accepted'; code: string | null }
  | { type: 'deny-pressed' }
  /** invariant: `gone` when the sign-in is no longer there to answer. */
  | { type: 'refused'; error: string; gone: boolean };

export const initialSignIn: SignInState = {
  phase: 'loading',
  machine: null,
  holdsKey: false,
  error: null,
  code: null,
};

export function signInReducer(state: SignInState, action: SignInAction): SignInState {
  switch (action.type) {
    case 'loaded':
      return {
        phase: action.state === 'expired' ? 'gone' : action.state,
        machine: action.machine,
        holdsKey: action.holdsKey,
        error: null,
        code: null,
      };
    case 'missing':
      return { ...state, phase: 'gone', machine: null };
    case 'accept-pressed':
      return canAccept(state) ? { ...state, phase: 'accepting', error: null } : state;
    case 'accepted':
      return { ...state, phase: 'accepted', error: null, code: action.code };
    case 'deny-pressed':
      return state.phase === 'waiting' ? { ...state, phase: 'denied', error: null } : state;
    case 'refused':
      return { ...state, phase: action.gone ? 'gone' : 'waiting', error: action.error };
  }
}

export function canAccept(state: SignInState): boolean {
  return state.phase === 'waiting' && state.holdsKey;
}

export function canDeny(state: SignInState): boolean {
  return state.phase === 'waiting';
}
