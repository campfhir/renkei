/**
 * A link that lets its holder choose a new password, for someone who
 * forgot theirs. An administrator makes it and hands it over; it is good
 * for a day and works once, and a new link ends the one before it.
 *
 * It changes the password and nothing else. The second step stays and is
 * asked for at the next sign-in, so the link alone signs nobody in.
 * Whoever holds it can use it: only a hash of its token is kept.
 */

import { createHash, randomBytes, randomUUID } from 'crypto';
import { getDataStore } from '@renkei/db';
import { hashPassword } from './passwords';
import { passwordProblem } from './rules';

export const RESET_HOURS = 24;
const RESET_MS = RESET_HOURS * 60 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const resetPath = (token: string): string => `/sign-in/reset/${token}`;

/** A link for this person's password, or null when they have no password. */
export async function createPasswordReset(
  subject: string,
  by: string,
  origin: string,
  now: Date
): Promise<{ link: string; expiresAt: Date } | null> {
  const store = getDataStore().passwordLogins;
  const credential = await store.credentialOf(subject);
  if (!credential) return null;
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + RESET_MS);
  await store.createReset({
    id: randomUUID(),
    tokenHash: hashToken(token),
    loginId: credential.loginId,
    createdBy: by,
    expiresAt,
  });
  return { link: `${origin}${resetPath(token)}`, expiresAt };
}

/** Whose password a link is for, while the link is good. */
export async function openPasswordReset(
  token: string,
  now: Date
): Promise<{ id: string; loginId: string; subject: string; username: string } | null> {
  const reset = await getDataStore().passwordLogins.reset(hashToken(token));
  if (!reset || reset.usedAt || reset.expiresAt <= now) return null;
  return reset;
}

export type PasswordReset =
  { ok: true; subject: string } | { ok: false; status: number; error: string };

export const RESET_OVER = 'This link is no longer valid.';

/**
 * Choose the new password. The link is used up, any lock on the login
 * ends, and every session the person holds ends with the old password.
 */
export async function resetPassword(
  token: string,
  password: string,
  now: Date
): Promise<PasswordReset> {
  const store = getDataStore();
  const reset = await openPasswordReset(token, now);
  if (!reset) return { ok: false, status: 410, error: RESET_OVER };
  const problem = passwordProblem(password, reset.username);
  if (problem) return { ok: false, status: 400, error: problem };
  const passwordHash = await hashPassword(password);
  // Used up before the password changes: two presses change it once.
  if (!(await store.passwordLogins.spendReset(reset.id, now))) {
    return { ok: false, status: 410, error: RESET_OVER };
  }
  await store.passwordLogins.setPasswordHash(reset.loginId, passwordHash, now);
  await store.passwordLogins.noteSuccess(reset.loginId);
  await store.sessions.revokeAll(reset.subject);
  return { ok: true, subject: reset.subject };
}
