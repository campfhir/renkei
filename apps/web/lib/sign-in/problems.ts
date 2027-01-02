/**
 * What the sign-in page says when the last try did not sign anyone in.
 * The callback sends a word; the page says the sentence.
 */
const PROBLEMS: Record<string, string> = {
  'no-account': 'This account has not been invited.',
  deactivated: 'This account is deactivated. Ask an administrator.',
  cancelled: 'Sign-in was cancelled.',
  expired: 'That took too long. Try again.',
  unavailable: 'That way of signing in is not available right now.',
  failed: 'Could not sign you in. Try again.',
};

export function signInProblem(problem: string | undefined): string | null {
  if (!problem) return null;
  return PROBLEMS[problem] ?? PROBLEMS.failed;
}
