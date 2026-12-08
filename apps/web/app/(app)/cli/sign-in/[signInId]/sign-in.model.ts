/**
 * The page a person accepts a CLI sign-in on (lib/cli/sign-in.ts): which
 * machine asks, whether this browser can answer, and what a press of
 * Accept or Deny leaves on the screen.
 */

export interface AskingMachine {
  label: string;
  /** The machine's key code, as its terminal shows it. */
  code: string;
  /** The machine's public key, base64: what the person's key is sealed to. */
  publicKey: string;
  askedAt: string;
}

export type SignInPhase =
  /** Not read yet. */
  | 'loading'
  /** The machine waits for an answer. */
  | 'waiting'
  | 'accepting'
  | 'accepted'
  | 'denied'
  /** Expired, answered elsewhere, or never there. */
  | 'gone';

export interface SignInState {
  phase: SignInPhase;
  machine: AskingMachine | null;
  /** This browser holds the person's user key, which accepting hands on. */
  holdsKey: boolean;
  /** Why the last press did nothing. */
  error: string | null;
  /**
   * The code to type into the machine's terminal, once accepted: a machine
   * the browser cannot be sent back to is told this way.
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
  /** `code` when the machine has to be typed its answer; null when the browser is sent to it. */
  | { type: 'accepted'; code: string | null }
  | { type: 'deny-pressed' }
  /** The server would not take the answer; `gone` when the sign-in is no longer there to answer. */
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

/** Accept is offered only for a waiting machine, from a browser that has the key to hand on. */
export function canAccept(state: SignInState): boolean {
  return state.phase === 'waiting' && state.holdsKey;
}

export function canDeny(state: SignInState): boolean {
  return state.phase === 'waiting';
}
