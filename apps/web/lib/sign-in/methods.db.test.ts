/**
 * @jest-environment node
 *
 * A person's ways in, on a database of the test's own: what may be taken
 * away and what may not, a new password for an old one, another account
 * linked, and an administrator's reset.
 */

import { randomUUID } from 'crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { linkLogin } from './linking';
import {
  addPassword,
  changePassword,
  LAST_SECOND_STEP,
  ONLY_LOGIN,
  removeLogin,
  removePasskey,
  removeTotp,
  resetSecondStep,
  SECOND_STEP_FIRST,
  signInMethods,
} from './methods';
import {
  createPasswordReset,
  openPasswordReset,
  RESET_OVER,
  resetPassword,
} from './password/reset';
import { checkPassword, VERIFY_PATH } from './password/sign-in';
import { hashPassword, passwordMatches } from './password/passwords';
import { PASSWORD_ISSUER, PASSWORD_PROVIDER } from './providers';

useTestDataStore();

// A password is hashed at the cost a deployment hashes it at, a quarter
// of a second each on an idle machine, and a test here checks up to a
// dozen: more than Jest's five seconds on a busy one.
jest.setTimeout(30_000);

const NOW = new Date('2030-01-01T00:00:00Z');
const PASSWORD = 'correct horse battery';
const GOOGLE = { provider: 'google', issuer: 'https://accounts.google.com', externalId: '1001' };

/** Ann, with a password and an authenticator app. */
async function withPassword(subject = 'ann') {
  const store = getDataStore();
  const email = `${subject}@partner.test`;
  const login = await store.logins.createIfAbsent({
    id: randomUUID(),
    subject,
    provider: PASSWORD_PROVIDER,
    issuer: PASSWORD_ISSUER,
    externalId: email,
    email,
  });
  await store.passwordLogins.createCredential({
    loginId: login.id,
    username: email,
    passwordHash: await hashPassword(PASSWORD),
  });
  await store.passwordLogins.startTotp(subject, 'sealed');
  await store.passwordLogins.confirmTotp(subject, 1, NOW);
  await store.passwordLogins.setRecoveryCodes(subject, ['hash-1', 'hash-2']);
  return login;
}

const addPasskey = (subject: string, name: string) => {
  const id = randomUUID();
  return getDataStore()
    .passwordLogins.addPasskey({
      id,
      subject,
      credentialId: `credential-${id}`,
      publicKey: 'key',
      counter: 0,
      transports: [],
      name,
    })
    .then(() => id);
};

describe('the last second step beside a password', () => {
  it('an only authenticator app stays', async () => {
    await withPassword();
    expect(await removeTotp('ann')).toEqual({ ok: false, status: 409, error: LAST_SECOND_STEP });
    expect((await signInMethods('ann')).totp).toBe(true);
  });

  it('an only passkey stays, and one of two goes', async () => {
    await withPassword();
    const laptop = await addPasskey('ann', 'Laptop');
    expect(await removeTotp('ann')).toEqual({ ok: true });
    expect(await removePasskey('ann', laptop)).toMatchObject({
      ok: false,
      error: LAST_SECOND_STEP,
    });

    const phone = await addPasskey('ann', 'Phone');
    expect(await removePasskey('ann', laptop)).toEqual({ ok: true });
    expect((await signInMethods('ann')).passkeys.map((passkey) => passkey.name)).toEqual(['Phone']);
    expect(await removePasskey('ann', phone)).toMatchObject({ ok: false, status: 409 });
  });

  it('a passkey is removed only by the person whose it is', async () => {
    await withPassword('ann');
    await withPassword('bob');
    const anns = await addPasskey('ann', 'Laptop');
    expect(await removePasskey('bob', anns)).toMatchObject({ ok: false, status: 404 });
    expect((await signInMethods('ann')).passkeys).toHaveLength(1);
  });

  it('an app still being set up does not count as a second step', async () => {
    const store = getDataStore();
    await withPassword();
    const laptop = await addPasskey('ann', 'Laptop');
    await removeTotp('ann');
    await store.passwordLogins.startTotp('ann', 'sealed-2');
    expect((await signInMethods('ann')).totp).toBe(false);
    expect(await removePasskey('ann', laptop)).toMatchObject({
      ok: false,
      error: LAST_SECOND_STEP,
    });
  });
});

describe('a person’s logins', () => {
  it('an only login stays', async () => {
    const login = await withPassword();
    expect(await removeLogin('ann', login.id)).toEqual({
      ok: false,
      status: 409,
      error: ONLY_LOGIN,
    });
  });

  it('an account signed in to is linked to the person who holds the session, once', async () => {
    await withPassword();
    expect(await linkLogin('ann', GOOGLE, 'ann@gmail.test', NOW)).toBe('linked');
    expect(await linkLogin('ann', GOOGLE, 'ann@gmail.test', NOW)).toBe('already');
    const methods = await signInMethods('ann');
    expect(methods.logins.map((login) => login.provider).sort()).toEqual(['google', 'password']);
    expect(methods.logins.find((login) => login.provider === 'google')).toMatchObject({
      name: 'ann@gmail.test',
      lastUsedAt: NOW.toISOString(),
    });
  });

  it('an account that is someone else’s login stays theirs', async () => {
    await withPassword('ann');
    await withPassword('bob');
    await linkLogin('bob', GOOGLE, 'shared@gmail.test', NOW);
    expect(await linkLogin('ann', GOOGLE, 'shared@gmail.test', NOW)).toBe('taken');
    expect((await getDataStore().logins.find(GOOGLE))?.subject).toBe('bob');
    expect((await signInMethods('ann')).logins).toHaveLength(1);
  });

  it('with another login linked, the password can go, and the second step with nothing to guard is free to go too', async () => {
    const password = await withPassword();
    await linkLogin('ann', GOOGLE, null, NOW);
    expect(await removeLogin('ann', password.id)).toEqual({ ok: true });
    const methods = await signInMethods('ann');
    expect(methods.password).toBe(false);
    expect(await getDataStore().passwordLogins.credentialOf('ann')).toBeNull();
    expect(await removeTotp('ann')).toEqual({ ok: true });
  });

  it('a login is removed only by the person whose it is', async () => {
    await withPassword('ann');
    const bobs = await withPassword('bob');
    await linkLogin('ann', GOOGLE, null, NOW);
    expect(await removeLogin('ann', bobs.id)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('changing a password', () => {
  it('takes the current one and a new one that passes the rules', async () => {
    await withPassword();
    const later = new Date(NOW.getTime() + 60_000);
    expect(await changePassword('ann', 'not the password', 'another long password', later)).toEqual(
      { ok: false, status: 403, error: 'Your current password is not right.' }
    );
    expect(await changePassword('ann', PASSWORD, 'short', later)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(await changePassword('ann', PASSWORD, 'another long password', later)).toEqual({
      ok: true,
    });
    const credential = await getDataStore().passwordLogins.credentialOf('ann');
    expect(credential?.changedAt).toEqual(later);
    expect(await passwordMatches('another long password', credential?.passwordHash ?? '')).toBe(
      true
    );
    expect(await passwordMatches(PASSWORD, credential?.passwordHash ?? '')).toBe(false);
  });

  it('is not for someone with no password', async () => {
    await linkLogin('cy', GOOGLE, null, NOW);
    expect(await changePassword('cy', 'x', 'another long password', NOW)).toMatchObject({
      status: 404,
    });
  });
});

describe('an administrator’s reset', () => {
  it('takes the app, passkeys and codes, ends a lock, and leaves the password', async () => {
    const store = getDataStore().passwordLogins;
    const login = await withPassword();
    await addPasskey('ann', 'Laptop');
    await store.noteFailure(login.id, 1, new Date(NOW.getTime() + 900_000));

    expect(await resetSecondStep('ann')).toBe(true);
    expect(await signInMethods('ann')).toMatchObject({
      password: true,
      totp: false,
      passkeys: [],
      recoveryCodesLeft: 0,
    });
    expect(await store.credentialOf('ann')).toMatchObject({ failedCount: 0, lockedUntil: null });
  });

  it('has nothing to reset for someone with no password', async () => {
    await linkLogin('cy', GOOGLE, null, NOW);
    expect(await resetSecondStep('cy')).toBe(false);
  });
});

describe('a first password, for someone who signs in another way', () => {
  const cy = async (email = 'Cy@Gmail.test') => {
    const store = getDataStore();
    await store.identities.upsert({ subject: 'cy', email, displayName: 'Cy', idpGroups: [] });
    await linkLogin('cy', GOOGLE, email, NOW);
  };

  it('waits for a second step', async () => {
    await cy();
    expect(await addPassword('cy', 'Cy@Gmail.test', PASSWORD)).toEqual({
      ok: false,
      status: 409,
      error: SECOND_STEP_FIRST,
    });
    expect((await signInMethods('cy')).password).toBe(false);
  });

  it('is typed with the account’s address, and still asks for the second step at sign-in', async () => {
    await cy();
    await addPasskey('cy', 'Laptop');
    expect(await addPassword('cy', 'cy@gmail.test', 'short')).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(await addPassword('cy', 'Cy@Gmail.test', PASSWORD)).toEqual({ ok: true });
    expect(await addPassword('cy', 'Cy@Gmail.test', PASSWORD)).toMatchObject({
      ok: false,
      status: 409,
    });

    const methods = await signInMethods('cy');
    expect(methods.logins.map((login) => login.provider).sort()).toEqual(['google', 'password']);
    const checked = await checkPassword(
      { username: 'cy@gmail.test', password: PASSWORD, returnPath: null },
      NOW
    );
    expect(checked).toMatchObject({ ok: true, next: VERIFY_PATH });
    // And now the passkey is the last second step beside a password.
    expect(await removePasskey('cy', methods.passkeys[0].id)).toMatchObject({
      error: LAST_SECOND_STEP,
    });
  });

  it('takes an address of their choosing, matched whatever its case, and leaves the account’s address alone', async () => {
    await cy();
    await addPasskey('cy', 'Laptop');
    expect(await addPassword('cy', 'not an address', PASSWORD)).toMatchObject({ status: 400 });
    expect(await addPassword('cy', '  Cy.Work@Example.Test ', PASSWORD)).toEqual({ ok: true });
    expect((await getDataStore().identities.get('cy'))?.email).toBe('Cy@Gmail.test');
    for (const typed of ['cy.work@example.test', 'CY.WORK@EXAMPLE.TEST', ' Cy.Work@Example.test']) {
      expect(
        await checkPassword({ username: typed, password: PASSWORD, returnPath: null }, NOW)
      ).toMatchObject({ ok: true });
    }
    const other = await checkPassword(
      { username: 'cy@gmail.test', password: PASSWORD, returnPath: null },
      NOW
    );
    expect(other.ok).toBe(false);
  });

  it('is not made under an address that already has a password, whatever its case', async () => {
    await withPassword('ann');
    await cy();
    await addPasskey('cy', 'Laptop');
    expect(await addPassword('cy', 'ANN@Partner.test', PASSWORD)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect((await signInMethods('cy')).logins).toHaveLength(1);
  });
});

describe('a password reset link', () => {
  const ORIGIN = 'https://renkei.test';
  const tokenOf = (link: string) => link.split('/').pop() ?? '';
  const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000);

  it('is made only for someone with a password', async () => {
    await linkLogin('cy', GOOGLE, null, NOW);
    expect(await createPasswordReset('cy', 'admin', ORIGIN, NOW)).toBeNull();
  });

  it('changes the password, ends a lock and every session, and keeps the second step', async () => {
    const store = getDataStore();
    const login = await withPassword();
    await store.passwordLogins.noteFailure(login.id, 1, hours(1));
    await store.sessions.create({
      id: randomUUID(),
      subject: 'ann',
      roles: [],
      permissions: [],
      expiresAt: hours(5),
    });
    const made = await createPasswordReset('ann', 'admin', ORIGIN, NOW);
    expect(made?.link).toMatch(/^https:\/\/renkei\.test\/sign-in\/reset\/[\w-]{43}$/);
    expect(made?.expiresAt).toEqual(hours(24));
    const token = tokenOf(made?.link ?? '');
    expect(await openPasswordReset(token, NOW)).toMatchObject({
      subject: 'ann',
      username: 'ann@partner.test',
    });

    expect(await resetPassword(token, 'short', NOW)).toMatchObject({ ok: false, status: 400 });
    expect(await resetPassword(token, 'another long password', NOW)).toEqual({
      ok: true,
      subject: 'ann',
    });
    expect(await store.sessions.latestRolesOf('ann')).toBeNull();
    expect(await store.passwordLogins.credentialOf('ann')).toMatchObject({
      failedCount: 0,
      lockedUntil: null,
    });
    expect((await signInMethods('ann')).totp).toBe(true);
    const old = await checkPassword(
      { username: 'ann@partner.test', password: PASSWORD, returnPath: null },
      NOW
    );
    expect(old.ok).toBe(false);
    const fresh = await checkPassword(
      { username: 'ann@partner.test', password: 'another long password', returnPath: null },
      NOW
    );
    // The link alone signs nobody in: the second step is next.
    expect(fresh).toMatchObject({
      ok: true,
      next: VERIFY_PATH,
    });
  });

  it('works once, for a day, and a new link ends the one before', async () => {
    await withPassword();
    const first = tokenOf((await createPasswordReset('ann', 'admin', ORIGIN, NOW))?.link ?? '');
    const second = tokenOf((await createPasswordReset('ann', 'admin', ORIGIN, NOW))?.link ?? '');
    expect(await openPasswordReset(first, NOW)).toBeNull();
    expect(await openPasswordReset(second, hours(24))).toBeNull();
    expect(await resetPassword(second, 'another long password', hours(25))).toEqual({
      ok: false,
      status: 410,
      error: RESET_OVER,
    });

    expect((await resetPassword(second, 'another long password', hours(1))).ok).toBe(true);
    expect(await resetPassword(second, 'yet another password', hours(1))).toMatchObject({
      status: 410,
    });
    expect(await openPasswordReset('a-token-nobody-made', NOW)).toBeNull();
  });
});
