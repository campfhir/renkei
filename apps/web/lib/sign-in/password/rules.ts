/**
 * What a username and a password must be. A username is what a password
 * is typed with: the person chooses it, it need not be an address, and
 * its case does not matter.
 *
 * What a password must be. Length is the only rule: a long phrase is
 * better than a short one with a symbol in it. Pure, so the form that
 * takes a password and the server that keeps it say the same.
 */

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 200;

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 254;

/** A username as it is kept and compared: trimmed, lower case. */
export const normalUsername = (username: string): string => username.trim().toLowerCase();

/** Why a username will not do, as a sentence, or null when it will. */
export function usernameProblem(username: string): string | null {
  const name = username.trim();
  if (name.length < USERNAME_MIN) return `Use at least ${USERNAME_MIN} characters.`;
  if (name.length > USERNAME_MAX) return `Use at most ${USERNAME_MAX} characters.`;
  if (/\s/.test(name)) return 'A username has no spaces.';
  return null;
}

/** Why a password will not do, as a sentence, or null when it will. */
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  if (password.trim().toLowerCase() === normalUsername(username)) {
    return 'Do not use your username.';
  }
  return null;
}
