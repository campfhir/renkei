import {
  canAccept,
  canDeny,
  initialSignIn,
  signInReducer,
  type AskingMachine,
  type SignInAction,
} from './sign-in.model';

const machine: AskingMachine = {
  label: 'ada-laptop',
  code: 'OBP6E-4K7VG',
  publicKey: 'a2V5',
  askedAt: '2026-01-01T00:00:00.000Z',
};

const after = (...actions: SignInAction[]) => actions.reduce(signInReducer, initialSignIn);
const waiting = (holdsKey = true): SignInAction => ({
  type: 'loaded',
  state: 'waiting',
  machine,
  holdsKey,
});

const acceptedAlready: SignInAction = {
  type: 'loaded',
  state: 'accepted',
  machine,
  holdsKey: true,
};

describe('accepting a CLI sign-in', () => {
  it('offers nothing until the sign-in has been read', () => {
    expect(canAccept(initialSignIn)).toBe(false);
    expect(canDeny(initialSignIn)).toBe(false);
  });

  it('offers Accept and Deny for a waiting machine, with its name and code', () => {
    const state = after(waiting());
    expect(state.machine).toEqual(machine);
    expect(canAccept(state)).toBe(true);
    expect(canDeny(state)).toBe(true);
  });

  it('cannot accept from a browser that does not hold the key, but can still deny', () => {
    const state = after(waiting(false));
    expect(canAccept(state)).toBe(false);
    expect(signInReducer(state, { type: 'accept-pressed' })).toBe(state);
    expect(canDeny(state)).toBe(true);
  });

  it('takes Accept off while the answer is on its way, then says the machine is signed in', () => {
    const pressed = after(waiting(), { type: 'accept-pressed' });
    expect(pressed.phase).toBe('accepting');
    expect(canAccept(pressed)).toBe(false);
    expect(canDeny(pressed)).toBe(false);
    expect(signInReducer(pressed, { type: 'accepted', code: null }).phase).toBe('accepted');
  });

  it('shows the code to type when the machine cannot be reached from the browser', () => {
    const state = after(
      waiting(),
      { type: 'accept-pressed' },
      { type: 'accepted', code: 'ABCDE-FGH23' }
    );
    expect(state.phase).toBe('accepted');
    expect(state.code).toBe('ABCDE-FGH23');
    // why: read again later, the code is not there to be shown twice.
    expect(signInReducer(state, acceptedAlready).code).toBeNull();
  });

  it('a refused Accept puts the buttons back and shows why', () => {
    const state = after(
      waiting(),
      { type: 'accept-pressed' },
      {
        type: 'refused',
        error: 'The key service could not be reached.',
        gone: false,
      }
    );
    expect(state.error).toBe('The key service could not be reached.');
    expect(canAccept(state)).toBe(true);
  });

  it('an answer that came too late leaves nothing to press', () => {
    const state = after(
      waiting(),
      { type: 'accept-pressed' },
      {
        type: 'refused',
        error: 'That sign-in is gone or already answered.',
        gone: true,
      }
    );
    expect(state.phase).toBe('gone');
    expect(canAccept(state)).toBe(false);
    expect(canDeny(state)).toBe(false);
  });

  it('Deny ends it at once', () => {
    const state = after(waiting(), { type: 'deny-pressed' });
    expect(state.phase).toBe('denied');
    expect(canAccept(state)).toBe(false);
  });

  it('an expired, answered or unknown sign-in offers nothing', () => {
    expect(after({ type: 'loaded', state: 'expired', machine, holdsKey: true }).phase).toBe('gone');
    expect(after({ type: 'missing' }).phase).toBe('gone');
    for (const state of ['accepted', 'denied'] as const) {
      const read = after({ type: 'loaded', state, machine, holdsKey: true });
      expect(read.phase).toBe(state);
      expect(canAccept(read)).toBe(false);
      expect(canDeny(read)).toBe(false);
    }
  });
});
