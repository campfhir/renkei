import {
  canVerify,
  codeBody,
  init,
  methodsOf,
  reducer,
  type SecondStepAction,
} from './second-step.model';

const both = { totp: true, passkeys: true };
const appOnly = { totp: true, passkeys: false };
const after = (available: typeof both, ...actions: SecondStepAction[]) =>
  actions.reduce(reducer, init(available));

describe('the second step of a password sign-in', () => {
  it('offers what the person set up, a passkey first, and a recovery code always', () => {
    expect(methodsOf(both)).toEqual(['passkey', 'totp', 'recovery']);
    expect(methodsOf(appOnly)).toEqual(['totp', 'recovery']);
    expect(methodsOf({ totp: false, passkeys: true })).toEqual(['passkey', 'recovery']);
    expect(init(both).method).toBe('passkey');
    expect(init(appOnly).method).toBe('totp');
  });

  it('verifies an app’s code once six digits are typed, spaced or not', () => {
    expect(canVerify(after(appOnly, { type: 'codeChanged', code: '12345' }))).toBe(false);
    const typed = after(appOnly, { type: 'codeChanged', code: '123 456' });
    expect(canVerify(typed)).toBe(true);
    expect(codeBody(typed)).toEqual({ totp: '123456' });
  });

  it('verifies a recovery code once all ten characters are typed', () => {
    const chosen = { type: 'methodChosen', method: 'recovery' } as const;
    expect(canVerify(after(appOnly, chosen, { type: 'codeChanged', code: 'abcde-fgh' }))).toBe(
      false
    );
    const typed = after(appOnly, chosen, { type: 'codeChanged', code: ' abcde-fghjk ' });
    expect(canVerify(typed)).toBe(true);
    expect(codeBody(typed)).toEqual({ recovery: 'abcde-fghjk' });
  });

  it('starts another way with nothing typed and no complaint', () => {
    const state = after(
      appOnly,
      { type: 'codeChanged', code: '123456' },
      { type: 'refused', error: 'That code is not right.', over: false },
      { type: 'methodChosen', method: 'recovery' }
    );
    expect(state).toMatchObject({ method: 'recovery', code: '', error: null });
  });

  it('clears a wrong code, says so, and takes another', () => {
    const state = after(
      appOnly,
      { type: 'codeChanged', code: '123456' },
      { type: 'sent' },
      { type: 'refused', error: 'That code is not right.', over: false }
    );
    expect(state).toMatchObject({ code: '', busy: false, error: 'That code is not right.' });
    expect(canVerify(reducer(state, { type: 'codeChanged', code: '654321' }))).toBe(true);
  });

  it('takes nothing more once the attempt is over', () => {
    const state = after(
      both,
      { type: 'sent' },
      {
        type: 'refused',
        error: 'Too many tries. Try again in 15 minutes.',
        over: true,
      }
    );
    expect(state.over).toBe(true);
    expect(canVerify(state)).toBe(false);
    expect(canVerify(after(both, { type: 'sent' }))).toBe(false);
  });

  it('sends no code for a passkey', () => {
    expect(codeBody(init(both))).toBeNull();
    expect(canVerify(init(both))).toBe(true);
  });
});
