/**
 * What a password must be. Length is the only rule: a long phrase is
 * better than a short one with a symbol in it. Pure, so the form that
 * takes a password and the server that keeps it say the same.
 */

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 200;

/** Why a password will not do, as a sentence, or null when it will. */
export function passwordProblem(password: string, email: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (password.trim().toLowerCase() === email.trim().toLowerCase()) {
    return 'Do not use your email address.';
  }
  return null;
}
