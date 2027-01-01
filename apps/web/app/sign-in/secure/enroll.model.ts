/**
 * Setting a second step up before a first password sign-in ends: the
 * person picks a passkey or an authenticator app, proves it works, is
 * shown their recovery codes once, and goes on only after saying they
 * kept them.
 */

/** `ready`: a second step was set up on an earlier visit, and only going on is left. */
export type EnrollStep = 'choose' | 'totp' | 'codes' | 'ready';

export interface EnrollState {
  step: EnrollStep;
  /** The authenticator app's secret, while it is being set up. */
  secret: string;
  /** What an app opens to take the secret. */
  uri: string;
  /** The setup key was copied: its button says so until the step is left. */
  copied: boolean;
  code: string;
  recoveryCodes: string[];
  kept: boolean;
  busy: boolean;
  error: string | null;
  /** The attempt ended: the password is asked for again. */
  over: boolean;
}

export type EnrollAction =
  | { type: 'sent' }
  | { type: 'totpStarted'; secret: string; uri: string }
  | { type: 'secretCopied' }
  | { type: 'codeChanged'; code: string }
  | { type: 'back' }
  | { type: 'setUp'; recoveryCodes: string[] }
  | { type: 'keptChanged'; kept: boolean }
  | { type: 'refused'; error: string; over: boolean };

export const init = (ready = false): EnrollState => ({
  step: ready ? 'ready' : 'choose',
  secret: '',
  uri: '',
  copied: false,
  code: '',
  recoveryCodes: [],
  kept: false,
  busy: false,
  error: null,
  over: false,
});

export function reducer(state: EnrollState, action: EnrollAction): EnrollState {
  switch (action.type) {
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'totpStarted':
      return {
        ...state,
        step: 'totp',
        secret: action.secret,
        uri: action.uri,
        code: '',
        busy: false,
      };
    case 'secretCopied':
      return { ...state, copied: true };
    case 'codeChanged':
      return { ...state, code: action.code };
    case 'back':
      return state.step === 'totp' ? { ...init() } : state;
    case 'setUp':
      return {
        ...state,
        step: 'codes',
        secret: '',
        uri: '',
        copied: false,
        code: '',
        recoveryCodes: action.recoveryCodes,
        busy: false,
      };
    case 'keptChanged':
      return { ...state, kept: action.kept };
    case 'refused':
      return { ...state, code: '', busy: false, error: action.error, over: action.over };
  }
}

export const canChoose = (state: EnrollState): boolean => !state.busy && !state.over;

/** The app's first code is whole. */
export const canConfirm = (state: EnrollState): boolean =>
  canChoose(state) && /^\d{6}$/.test(state.code.replace(/\s/g, ''));

export const confirmBody = (state: EnrollState) => ({ totp: state.code.replace(/\s/g, '') });

/** The person goes on only once they say the codes are kept. */
export const canFinish = (state: EnrollState): boolean =>
  canChoose(state) && (state.step === 'ready' || (state.step === 'codes' && state.kept));

/** Where a passkey is made: on this device, or on a phone that scans the browser's code. */
export type PasskeyDevice = 'here' | 'phone';

/** What the browser's passkey request is asked for with. */
export const passkeyAsk = (device: PasskeyDevice): { device?: 'phone' } =>
  device === 'phone' ? { device: 'phone' } : {};

/** The codes as one text to copy or keep in a file. */
export const codesText = (state: EnrollState): string => state.recoveryCodes.join('\n');

/** The secret as a person reads it off the screen: in fours. */
export const secretToRead = (state: EnrollState): string =>
  state.secret.replace(/(.{4})(?=.)/g, '$1 ');
