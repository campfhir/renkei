/**
 * A person's ways in, as Preferences › Security shows and changes them:
 * their logins, their password, and the second step a password asks for.
 *
 * Two things cannot be taken away: a person's only login, and the last
 * second step of someone who has a password — a password is never enough
 * alone, so while there is one there is a passkey or an authenticator
 * app beside it.
 */

import { randomUUID } from 'crypto';
import { getDataStore, type LoginRecord, type PasskeyRecord } from '@renkei/db';
import { hashPassword, passwordMatches } from './password/passwords';
import { passwordProblem } from './password/rules';
import { normalEmail } from './password/sign-in';
import { PASSWORD_ISSUER, PASSWORD_PROVIDER } from './providers';

export interface SignInMethods {
  logins: { id: string; provider: string; email: string | null; lastUsedAt: string | null }[];
  /** Whether one of the logins is a password. */
  password: boolean;
  totp: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
  recoveryCodesLeft: number;
}

const loginView = (login: LoginRecord) => ({
  id: login.id,
  provider: login.provider,
  email: login.email,
  lastUsedAt: login.lastUsedAt?.toISOString() ?? null,
});
const passkeyView = (passkey: PasskeyRecord) => ({
  id: passkey.id,
  name: passkey.name,
  createdAt: passkey.createdAt.toISOString(),
  lastUsedAt: passkey.lastUsedAt?.toISOString() ?? null,
});

export async function signInMethods(subject: string): Promise<SignInMethods> {
  const store = getDataStore();
  const [logins, totp, passkeys, recoveryCodesLeft] = await Promise.all([
    store.logins.listForSubject(subject),
    store.passwordLogins.totp(subject),
    store.passwordLogins.passkeys(subject),
    store.passwordLogins.recoveryCodesLeft(subject),
  ]);
  return {
    logins: logins.map(loginView),
    password: logins.some((login) => login.provider === PASSWORD_PROVIDER),
    totp: Boolean(totp?.confirmedAt),
    passkeys: passkeys.map(passkeyView),
    recoveryCodesLeft,
  };
}

export type Changed = { ok: true } | { ok: false; status: number; error: string };
const done: Changed = { ok: true };
const refuse = (status: number, error: string): Changed => ({ ok: false, status, error });

export const ONLY_LOGIN = 'This is your only way to sign in.';
export const LAST_SECOND_STEP = 'A password needs a second step. Add another one first.';

/** Take one of a person's logins away: never their only one. */
export async function removeLogin(subject: string, loginId: string): Promise<Changed> {
  const logins = getDataStore().logins;
  const mine = await logins.listForSubject(subject);
  if (!mine.some((login) => login.id === loginId)) return refuse(404, 'Not found');
  if (mine.length === 1) return refuse(409, ONLY_LOGIN);
  await logins.remove(subject, loginId);
  return done;
}

/** How many second steps a person has: their app, if confirmed, and each passkey. */
const secondStepCount = (methods: SignInMethods) =>
  (methods.totp ? 1 : 0) + methods.passkeys.length;

export async function removePasskey(subject: string, passkeyId: string): Promise<Changed> {
  const methods = await signInMethods(subject);
  if (!methods.passkeys.some((passkey) => passkey.id === passkeyId))
    return refuse(404, 'Not found');
  if (methods.password && secondStepCount(methods) === 1) return refuse(409, LAST_SECOND_STEP);
  await getDataStore().passwordLogins.removePasskey(subject, passkeyId);
  return done;
}

export async function removeTotp(subject: string): Promise<Changed> {
  const methods = await signInMethods(subject);
  if (!methods.totp) return refuse(404, 'Not found');
  if (methods.password && secondStepCount(methods) === 1) return refuse(409, LAST_SECOND_STEP);
  await getDataStore().passwordLogins.removeTotp(subject);
  return done;
}

/** A new password in the old one's place, for someone who knows the old one. */
export async function changePassword(
  subject: string,
  current: string,
  next: string,
  now: Date
): Promise<Changed> {
  const store = getDataStore().passwordLogins;
  const credential = await store.credentialOf(subject);
  if (!credential) return refuse(404, 'Not found');
  if (!(await passwordMatches(current, credential.passwordHash))) {
    return refuse(403, 'Your current password is not right.');
  }
  const problem = passwordProblem(next, credential.email);
  if (problem) return refuse(400, problem);
  await store.setPasswordHash(credential.loginId, await hashPassword(next), now);
  return done;
}

export const SECOND_STEP_FIRST = 'Add a passkey or an authenticator app first.';

const LOOKS_LIKE_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * A password for someone who signs in another way, only once they have a
 * second step: a password is never a person's only check. The address
 * it is typed with is theirs to choose. It names this login and nothing
 * else: it is matched whatever its case, it is not the account's
 * address, and it links to no other account that has it.
 */
export async function addPassword(
  subject: string,
  address: string,
  password: string
): Promise<Changed> {
  const store = getDataStore();
  const methods = await signInMethods(subject);
  if (methods.password) return refuse(409, 'You already have a password.');
  if (secondStepCount(methods) === 0) return refuse(409, SECOND_STEP_FIRST);
  const email = normalEmail(address);
  if (email.length > 254 || !LOOKS_LIKE_ADDRESS.test(email)) {
    return refuse(400, 'Enter an email address to sign in with.');
  }
  const problem = passwordProblem(password, email);
  if (problem) return refuse(400, problem);
  const taken = refuse(409, 'That address already has a password.');
  if (await store.passwordLogins.credentialByEmail(email)) return taken;

  const passwordHash = await hashPassword(password);
  const login = await store.logins.createIfAbsent({
    id: randomUUID(),
    subject,
    provider: PASSWORD_PROVIDER,
    issuer: PASSWORD_ISSUER,
    externalId: randomUUID(),
    email,
  });
  if (!(await store.passwordLogins.createCredential({ loginId: login.id, email, passwordHash }))) {
    await store.logins.remove(subject, login.id);
    return taken;
  }
  return done;
}

/**
 * An administrator's way out for someone who lost their second step and
 * their recovery codes: all of it goes and any lock ends, and their next
 * password sign-in sets a second step up again. False when the person
 * has no password, for whom there is nothing to reset.
 */
export async function resetSecondStep(subject: string): Promise<boolean> {
  const store = getDataStore().passwordLogins;
  const credential = await store.credentialOf(subject);
  if (!credential) return false;
  await store.clearSecondSteps(subject);
  await store.noteSuccess(credential.loginId);
  return true;
}
