/**
 * The hash kept of a token the app made itself and handed out once: a
 * sign-in attempt's cookie, a reset link. Only the hash is stored, so the
 * table does not say what the token was.
 */

import { createHash } from 'crypto';

export function hashToken(token: string): string {
  // Not a password: the token is 32 bytes from randomBytes, which no
  // guessing reaches however fast the hash. A slow hash is for what a
  // person chose, and that is scrypt's (passwords.ts).
  // codeql[js/insufficient-password-hash]
  return createHash('sha256').update(token).digest('hex');
}
