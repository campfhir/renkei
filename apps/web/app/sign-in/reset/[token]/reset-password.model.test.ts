import {
  canSubmit,
  init,
  problem,
  reducer,
  requestBody,
  type ResetPasswordAction,
} from './reset-password.model';

const EMAIL = 'ann@partner.test';
const after = (...actions: ResetPasswordAction[]) => actions.reduce(reducer, init());
const typed = (password: string, again: string) =>
  after({ type: 'passwordChanged', password }, { type: 'againChanged', again });

describe('choosing a new password from a reset link', () => {
  it('cannot be sent until a good password is typed twice', () => {
    expect(canSubmit(init(), EMAIL)).toBe(false);
    expect(canSubmit(typed('short', 'short'), EMAIL)).toBe(false);
    expect(canSubmit(typed('correct horse battery', 'correct horse'), EMAIL)).toBe(false);
    expect(canSubmit(typed('correct horse battery', 'correct horse battery'), EMAIL)).toBe(true);
  });

  it('says what is wrong with what was typed, and nothing before anything is', () => {
    expect(problem(init(), EMAIL)).toBeNull();
    expect(problem(typed('short', ''), EMAIL)).toBe('Use at least 12 characters.');
    expect(problem(typed('correct horse battery', 'correct'), EMAIL)).toBe(
      'The two passwords differ.'
    );
    expect(problem(typed('correct horse battery', 'correct horse battery'), EMAIL)).toBeNull();
  });

  it('sends the link’s token and the password', () => {
    expect(requestBody(typed('correct horse battery', 'correct horse battery'), 'tok')).toEqual({
      token: 'tok',
      password: 'correct horse battery',
    });
  });

  it('shows a refusal, frees the form, and clears it when the password is typed again', () => {
    const refused = reducer(
      reducer(typed('correct horse battery', 'correct horse battery'), { type: 'sent' }),
      {
        type: 'refused',
        error: 'This link is no longer valid.',
      }
    );
    expect(refused.busy).toBe(false);
    expect(problem(refused, EMAIL)).toBe('This link is no longer valid.');
    expect(reducer(refused, { type: 'passwordChanged', password: 'x' }).error).toBeNull();
  });
});
