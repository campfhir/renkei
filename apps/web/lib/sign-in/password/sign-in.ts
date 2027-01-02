/**
 * Signing in with a password, which is never enough alone.
 *
 * A right password starts an attempt: a token in the browser, its hash
 * here, good for ten minutes. The attempt becomes a session only when
 * the person's second step answers — or, for someone who has none yet,
 * once they have set one up. Five wrong tries in a row, of the password
 * or of the second step, lock the login for fifteen minutes.
 *
 * A password is typed with a username the person chose, matched
 * whatever its case. It is not their email: that is the person's, and is
 * proven on its own (lib/email-verification.ts).
 */

import { randomBytes, randomUUID } from 'crypto';
import { getDataStore, type SignInAttemptRecord } from '@renkei/db';
import { openInvite, personForInvitedAccount } from '@/lib/invites/invites';
import { PASSWORD_SIGN_IN, permissionsAtSignIn } from '@/lib/roles';
import { createSession, SESSION_TTL_SECONDS } from '@/lib/session';
import { PASSWORD_ISSUER, PASSWORD_PROVIDER } from '../providers';
import { hashPassword, passwordMatches } from './passwords';
import { normalUsername, passwordProblem, usernameProblem } from './rules';
import { hashToken } from './tokens';
import { USERNAME_TAKEN, usernameTaken } from './usernames';
import { hasSecondStep, secondStepsOf } from './second-step';

/** The cookie an attempt's token is kept in while its second step is awaited. */
export const ATTEMPT_COOKIE = 'renkei_sign_in';
export const ATTEMPT_SECONDS = 10 * 60;
export const LOCK_AFTER = 5;
export const LOCK_MINUTES = 15;
const LOCK_MS = LOCK_MINUTES * 60 * 1000;

export const VERIFY_PATH = '/sign-in/verify';
export const ENROLL_PATH = '/sign-in/secure';

export const attemptCookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: maxAgeSeconds,
});

/**
 * What a wrong username is checked against, so that a username nobody has
 * takes as long to refuse as a wrong password does.
 */
let nobody: Promise<string> | null = null;
const nobodysHash = () => (nobody ??= hashPassword(randomBytes(16).toString('hex')));

async function startAttempt(
  subject: string,
  loginId: string,
  returnPath: string | null,
  now: Date
): Promise<{ token: string; next: string }> {
  const token = randomBytes(32).toString('base64url');
  const enrolled = hasSecondStep(await secondStepsOf(subject));
  await getDataStore().passwordLogins.createAttempt(
    {
      id: randomUUID(),
      tokenHash: hashToken(token),
      subject,
      loginId,
      stage: enrolled ? 'second-step' : 'enroll',
      returnPath,
      expiresAt: new Date(now.getTime() + ATTEMPT_SECONDS * 1000),
    },
    now
  );
  return { token, next: enrolled ? VERIFY_PATH : ENROLL_PATH };
}

export type PasswordChecked =
  | { ok: true; subject: string; token: string; next: string }
  | { ok: false; reason: 'wrong' | 'locked' };

/** Check a username and a password. Right, the second step is next. */
export async function checkPassword(
  input: { username: string; password: string; returnPath: string | null },
  now: Date
): Promise<PasswordChecked> {
  const store = getDataStore().passwordLogins;
  const credential = await store.credentialByUsername(normalUsername(input.username));
  if (credential?.lockedUntil && credential.lockedUntil > now) {
    return { ok: false, reason: 'locked' };
  }
  const right = await passwordMatches(
    input.password,
    credential?.passwordHash ?? (await nobodysHash())
  );
  if (!credential || !right) {
    if (credential) {
      await store.noteFailure(credential.loginId, LOCK_AFTER, new Date(now.getTime() + LOCK_MS));
    }
    return { ok: false, reason: 'wrong' };
  }
  const attempt = await startAttempt(credential.subject, credential.loginId, input.returnPath, now);
  return { ok: true, subject: credential.subject, ...attempt };
}

export type PasswordMade =
  | { ok: true; subject: string; token: string; next: string }
  | { ok: false; status: number; error: string };

/**
 * Make the password login an invite offers: a new person, marked
 * external, whose address is the invite's and whose username is the one
 * they chose (the invite's address when they chose none). The invite is not used up
 * here; they join once they are signed in, second step and all.
 */
export async function makePasswordLogin(
  input: {
    inviteToken: string;
    name: string;
    username?: string;
    password: string;
    invitePath: string;
  },
  now: Date
): Promise<PasswordMade> {
  const open = await openInvite(input.inviteToken, now);
  if (!open) return { ok: false, status: 410, error: 'This invite is no longer valid.' };
  const email = open.invite.email.trim().toLowerCase();
  const username = normalUsername(input.username ?? email);
  const problem = usernameProblem(username) ?? passwordProblem(input.password, username);
  if (problem) return { ok: false, status: 400, error: problem };
  const name = input.name.trim().slice(0, 120);
  if (!name) return { ok: false, status: 400, error: 'Say what to call you.' };

  const store = getDataStore().passwordLogins;
  const taken = { ok: false as const, status: 409, error: USERNAME_TAKEN };
  if (await usernameTaken(username, null)) return taken;

  const passwordHash = await hashPassword(input.password);
  const account = {
    provider: PASSWORD_PROVIDER,
    issuer: PASSWORD_ISSUER,
    externalId: randomUUID(),
  };
  const subject = await personForInvitedAccount(account, email, name, now);
  const login = await getDataStore().logins.find(account);
  if (!login || !(await store.createCredential({ loginId: login.id, username, passwordHash }))) {
    return taken;
  }
  const attempt = await startAttempt(subject, login.id, input.invitePath, now);
  return { ok: true, subject, ...attempt };
}

/** The attempt a browser's token names, while it lasts. */
export async function attemptOf(
  token: string | undefined,
  now: Date
): Promise<SignInAttemptRecord | null> {
  if (!token) return null;
  const store = getDataStore().passwordLogins;
  const attempt = await store.attempt(hashToken(token));
  if (!attempt) return null;
  if (attempt.expiresAt <= now) {
    await store.deleteAttempt(attempt.id);
    return null;
  }
  return attempt;
}

/**
 * A wrong second step. It counts against the login as a wrong password
 * does, and the fifth ends the attempt: whoever holds the password alone
 * gets five guesses at a code, then waits. True when the attempt is over.
 */
export async function secondStepFailed(attempt: SignInAttemptRecord, now: Date): Promise<boolean> {
  const store = getDataStore().passwordLogins;
  await store.noteFailure(attempt.loginId, LOCK_AFTER, new Date(now.getTime() + LOCK_MS));
  const failed = await store.noteAttemptFailure(attempt.id);
  if (failed < LOCK_AFTER) return false;
  await store.deleteAttempt(attempt.id);
  return true;
}

export type SignedIn =
  | { ok: true; sessionId: string; landing: string }
  | { ok: false; reason: 'no-second-step' | 'no-session' | 'deactivated' };

/**
 * The attempt's second step is done: the person is signed in. An attempt
 * that was for setting one up ends here only once there is one.
 */
export async function finishSignIn(attempt: SignInAttemptRecord, now: Date): Promise<SignedIn> {
  const store = getDataStore();
  if (attempt.stage === 'enroll' && !hasSecondStep(await secondStepsOf(attempt.subject))) {
    return { ok: false, reason: 'no-second-step' };
  }
  const permissions = await permissionsAtSignIn(attempt.subject, now, PASSWORD_SIGN_IN);
  const session = await createSession(attempt.subject, permissions, SESSION_TTL_SECONDS);
  if (!session.ok) {
    return { ok: false, reason: session.err.type === 'DEACTIVATED' ? 'deactivated' : 'no-session' };
  }
  await store.passwordLogins.deleteAttempt(attempt.id);
  await store.passwordLogins.noteSuccess(attempt.loginId);
  const login = (await store.logins.listForSubject(attempt.subject)).find(
    (one) => one.id === attempt.loginId
  );
  if (login) await store.logins.touch(login.id, now, login.email);
  return { ok: true, sessionId: session.val.id, landing: attempt.returnPath ?? '/' };
}
