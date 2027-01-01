import { init, reducer, saveBody } from './password-switch.model';

describe('the password sign-in switch', () => {
  it('shows the new position at once, and sends it', () => {
    const state = reducer(init(false), { type: 'switched', enabled: true });
    expect(state).toEqual({ enabled: true, busy: true, error: null });
    expect(saveBody(true)).toEqual({ provider: 'password', enabled: true });
    expect(reducer(state, { type: 'saved' })).toEqual({ enabled: true, busy: false, error: null });
  });

  it('takes no second press while the first is being saved', () => {
    const state = reducer(init(false), { type: 'switched', enabled: true });
    expect(reducer(state, { type: 'switched', enabled: false })).toBe(state);
  });

  it('goes back to where it was and says why when the save is refused', () => {
    const state = [
      { type: 'switched', enabled: true } as const,
      { type: 'failed', error: 'Changing a sign-in provider needs a recent sign-in.' } as const,
    ].reduce(reducer, init(false));
    expect(state).toEqual({
      enabled: false,
      busy: false,
      error: 'Changing a sign-in provider needs a recent sign-in.',
    });
    expect(reducer(state, { type: 'switched', enabled: true }).error).toBeNull();
  });
});
