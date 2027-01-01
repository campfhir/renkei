import {
  canSubmit,
  init,
  reducer,
  requestBody,
  type PasswordFormAction,
} from './password-form.model';

const after = (...actions: PasswordFormAction[]) => actions.reduce(reducer, init());
const typed = [
  { type: 'usernameChanged', username: ' ann@partner.test ' },
  { type: 'passwordChanged', password: 'correct horse battery' },
] satisfies PasswordFormAction[];

describe('the password form on the sign-in page', () => {
  it('signs in only with a username and a password', () => {
    expect(canSubmit(init())).toBe(false);
    expect(canSubmit(after(typed[0]))).toBe(false);
    expect(canSubmit(after(...typed))).toBe(true);
  });

  it('sends the username trimmed, the password as typed, and where the person was going', () => {
    expect(requestBody(after(...typed), '/projects/p1')).toEqual({
      username: 'ann@partner.test',
      password: 'correct horse battery',
      redirect: '/projects/p1',
    });
    expect(requestBody(after(...typed), undefined)).toEqual({
      username: 'ann@partner.test',
      password: 'correct horse battery',
    });
  });

  it('is not sent twice while the first is on its way', () => {
    expect(canSubmit(after(...typed, { type: 'sent' }))).toBe(false);
  });

  it('keeps the username, clears the password and says why after a refusal', () => {
    const state = after(
      ...typed,
      { type: 'sent' },
      { type: 'refused', error: 'Wrong username or password.' }
    );
    expect(state).toMatchObject({
      username: ' ann@partner.test ',
      password: '',
      busy: false,
      error: 'Wrong username or password.',
    });
    expect(after(...typed, { type: 'refused', error: 'x' }, { type: 'sent' }).error).toBeNull();
  });
});
