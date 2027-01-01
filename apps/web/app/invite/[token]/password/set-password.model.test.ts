import {
  canSubmit,
  init,
  problem,
  reducer,
  requestBody,
  type SetPasswordAction,
} from './set-password.model';

const EMAIL = 'ann@partner.test';
const after = (...actions: SetPasswordAction[]) => actions.reduce(reducer, init());
const filled = [
  { type: 'nameChanged', name: ' Ann Lee ' },
  { type: 'passwordChanged', password: 'correct horse battery' },
  { type: 'againChanged', again: 'correct horse battery' },
] satisfies SetPasswordAction[];

describe('choosing a password from an invite', () => {
  it('goes on with a name and a long enough password typed twice the same', () => {
    expect(canSubmit(init(), EMAIL)).toBe(false);
    expect(canSubmit(after(filled[0], filled[1]), EMAIL)).toBe(false);
    expect(canSubmit(after(...filled), EMAIL)).toBe(true);
    expect(canSubmit(after(filled[1], filled[2]), EMAIL)).toBe(false);
  });

  it('says nothing before a password is typed, then what is wrong with it', () => {
    expect(problem(init(), EMAIL)).toBeNull();
    expect(problem(after({ type: 'passwordChanged', password: 'short' }), EMAIL)).toBe(
      'Use at least 12 characters.'
    );
    expect(problem(after({ type: 'passwordChanged', password: EMAIL.toUpperCase() }), EMAIL)).toBe(
      'Do not use your email address.'
    );
    expect(problem(after(filled[1]), EMAIL)).toBeNull();
  });

  it('says so when the second typing differs, and does not go on', () => {
    const state = after(filled[0], filled[1], { type: 'againChanged', again: 'correct horse' });
    expect(problem(state, EMAIL)).toBe('The two passwords differ.');
    expect(canSubmit(state, EMAIL)).toBe(false);
  });

  it('sends the invite’s token, the name trimmed and the password', () => {
    expect(requestBody(after(...filled), 'tok')).toEqual({
      token: 'tok',
      name: 'Ann Lee',
      password: 'correct horse battery',
    });
  });

  it('shows the server’s refusal until the password is typed again', () => {
    const refused = after(
      ...filled,
      { type: 'sent' },
      {
        type: 'refused',
        error: 'This address already has a password.',
      }
    );
    expect(problem(refused, EMAIL)).toBe('This address already has a password.');
    expect(refused.busy).toBe(false);
    expect(problem(reducer(refused, filled[1]), EMAIL)).toBeNull();
    expect(canSubmit(after(...filled, { type: 'sent' }), EMAIL)).toBe(false);
  });
});
