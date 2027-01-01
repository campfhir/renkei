import { signInProblem } from './problems';

describe('what the sign-in page says after a try that signed nobody in', () => {
  it('says nothing when nothing went wrong', () => {
    expect(signInProblem(undefined)).toBeNull();
  });

  it('tells an account nobody was given to ask for an invitation', () => {
    expect(signInProblem('no-account')).toMatch(/invited you/);
  });

  it('never shows a word it does not know; it says to try again', () => {
    expect(signInProblem('<script>')).toBe('Could not sign you in. Try again.');
  });
});
