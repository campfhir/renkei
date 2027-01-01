import {
  canSubmit,
  init,
  problem,
  reducer,
  requestBody,
  type SetPasswordAction,
} from './set-password.model';

const EMAIL = 'ann@partner.test';
const after = (...actions: SetPasswordAction[]) => actions.reduce(reducer, init(EMAIL));
const filled = [
  { type: 'nameChanged', name: ' Ann Lee ' },
  { type: 'passwordChanged', password: 'correct horse battery' },
  { type: 'againChanged', again: 'correct horse battery' },
] satisfies SetPasswordAction[];

describe('choosing a password from an invite', () => {
  it('goes on with a name and a long enough password typed twice the same', () => {
    expect(canSubmit(init(EMAIL))).toBe(false);
    expect(canSubmit(after(filled[0], filled[1]))).toBe(false);
    expect(canSubmit(after(...filled))).toBe(true);
    expect(canSubmit(after(filled[1], filled[2]))).toBe(false);
  });

  it('says nothing before a password is typed, then what is wrong with it', () => {
    expect(problem(init(EMAIL))).toBeNull();
    expect(problem(after({ type: 'passwordChanged', password: 'short' }))).toBe(
      'Use at least 12 characters.'
    );
    expect(problem(after({ type: 'passwordChanged', password: EMAIL.toUpperCase() }))).toBe(
      'Do not use your username.'
    );
    expect(problem(after(filled[1]))).toBeNull();
  });

  it('says so when the second typing differs, and does not go on', () => {
    const state = after(filled[0], filled[1], { type: 'againChanged', again: 'correct horse' });
    expect(problem(state)).toBe('The two passwords differ.');
    expect(canSubmit(state)).toBe(false);
  });

  it('starts the username as the invite’s address, and takes another', () => {
    expect(init(EMAIL).username).toBe(EMAIL);
    const renamed = after(...filled, { type: 'usernameChanged', username: ' ann.lee ' });
    expect(canSubmit(renamed)).toBe(true);
    expect(requestBody(renamed, 'tok').username).toBe('ann.lee');
    const spaced = after(...filled, { type: 'usernameChanged', username: 'ann lee' });
    expect(problem(spaced)).toBe('A username has no spaces.');
    expect(canSubmit(spaced)).toBe(false);
  });

  it('sends the invite’s token, the name trimmed, the username and the password', () => {
    expect(requestBody(after(...filled), 'tok')).toEqual({
      token: 'tok',
      name: 'Ann Lee',
      username: EMAIL,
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
    expect(problem(refused)).toBe('This address already has a password.');
    expect(refused.busy).toBe(false);
    expect(problem(reducer(refused, filled[1]))).toBeNull();
    expect(canSubmit(after(...filled, { type: 'sent' }))).toBe(false);
  });
});
