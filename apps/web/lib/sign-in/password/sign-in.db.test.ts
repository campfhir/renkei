/**
 * @jest-environment node
 *
 * Signing in with a password, on a database of the test's own: a
 * password login is made through an invite, is never enough alone, and
 * locks after five wrong tries of either step.
 */

jest.mock('@/lib/projects/project-keys', () => ({ shareProjectKey: jest.fn(async () => true) }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  createInvite,
  inviteTokenOfPath,
  joinThroughInvite,
  openInvite,
} from '@/lib/invites/invites';
import { getSessionById } from '@/lib/session';
import {
  addPasskey,
  beginTotp,
  checkPasskey,
  checkRecoveryCode,
  checkTotp,
  confirmTotp,
  issueRecoveryCodes,
  passkeyAuthenticationOptions,
  passkeyRegistrationOptions,
  secondStepsOf,
  siteOf,
} from './second-step';
import {
  attemptOf,
  checkPassword,
  ENROLL_PATH,
  finishSignIn,
  makePasswordLogin,
  secondStepFailed,
  VERIFY_PATH,
} from './sign-in';
import { softAuthenticator } from './soft-authenticator';
import { totpCode, totpStepAt } from './totp';

useTestDataStore();

// A password is hashed at the cost a deployment hashes it at, a quarter
// of a second each on an idle machine, and a test here checks up to a
// dozen: more than Jest's five seconds on a busy one.
jest.setTimeout(30_000);

const NOW = new Date('2030-01-01T00:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const ORIGIN = 'https://renkei.test';
const SITE = siteOf(ORIGIN);
const PASSWORD = 'correct horse battery';
const EMAIL = 'priya@partner.test';

let invite: string;

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
});

beforeEach(async () => {
  const store = getDataStore();
  await store.identities.upsert({
    subject: 'dana',
    email: 'dana@acme.test',
    displayName: 'Dana Whitfield',
    idpGroups: [],
  });
  const id = await store.projects.create({
    ownerSubject: 'dana',
    name: 'Website relaunch',
    goal: null,
    targetDate: null,
    members: [{ subject: 'dana', role: 'manager', note: null }],
    milestones: [],
  });
  const made = await createInvite(
    { subject: 'dana', role: 'manager', project: { id, name: 'Website relaunch' } },
    { email: 'Priya@Partner.test', role: 'contributor' },
    ORIGIN,
    NOW
  );
  if (!made.ok) throw new Error(made.error);
  invite = inviteTokenOfPath(new URL(made.link).pathname) ?? '';
});

/** Priya chose a password from her invite; her attempt awaits a second step being set up. */
async function registered() {
  const made = await makePasswordLogin(
    {
      inviteToken: invite,
      name: 'Priya Shah',
      password: PASSWORD,
      invitePath: `/invite/${invite}`,
    },
    NOW
  );
  if (!made.ok) throw new Error(made.error);
  const attempt = await attemptOf(made.token, NOW);
  if (!attempt) throw new Error('no attempt was started');
  return { ...made, attempt };
}

/** Priya with an authenticator app set up and her first sign-in finished. */
async function enrolled() {
  const { subject, attempt } = await registered();
  const begun = await beginTotp(subject, EMAIL);
  if (!begun) throw new Error('no secret was made');
  await confirmTotp(subject, totpCode(begun.secret, totpStepAt(NOW)), NOW);
  const recoveryCodes = await issueRecoveryCodes(subject);
  await finishSignIn(attempt, NOW);
  return { subject, secret: begun.secret, recoveryCodes };
}

/** A right password at `at`: the attempt it starts. */
async function passwordTyped(at: Date) {
  const checked = await checkPassword(
    { username: EMAIL, password: PASSWORD, returnPath: '/projects' },
    at
  );
  if (!checked.ok) throw new Error(checked.reason);
  const attempt = await attemptOf(checked.token, at);
  if (!attempt) throw new Error('no attempt was started');
  return { ...checked, attempt };
}

describe('choosing a password from an invite', () => {
  it('makes a person from outside whose address is the invite’s, signed in nowhere yet', async () => {
    const { subject, next, attempt } = await registered();
    const store = getDataStore();
    expect(await store.identities.get(subject)).toMatchObject({
      email: EMAIL,
      displayName: 'Priya Shah',
    });
    expect(await store.identities.externalSubjects()).toEqual([subject]);
    expect(await store.logins.listForSubject(subject)).toMatchObject([
      { provider: 'password', issuer: 'renkei' },
    ]);
    const kept = await store.passwordLogins.credentialByUsername(EMAIL);
    expect(kept?.passwordHash).toMatch(/^scrypt\$/);
    expect(kept?.passwordHash).not.toContain(PASSWORD);
    expect(next).toBe(ENROLL_PATH);
    expect(attempt).toMatchObject({ subject, stage: 'enroll', returnPath: `/invite/${invite}` });
    // The invite is theirs to take up once they are in.
    expect(await openInvite(invite, NOW)).not.toBeNull();
  });

  it('is refused for a password too short, a name left out, or an invite that ended', async () => {
    const base = { inviteToken: invite, name: 'Priya', password: PASSWORD, invitePath: '/x' };
    expect(await makePasswordLogin({ ...base, password: 'short' }, NOW)).toMatchObject({
      ok: false,
      status: 400,
      error: 'Use at least 12 characters.',
    });
    expect(await makePasswordLogin({ ...base, name: '  ' }, NOW)).toMatchObject({ status: 400 });
    expect(await makePasswordLogin({ ...base, password: 'PRIYA@partner.test' }, NOW)).toMatchObject(
      {
        error: 'Do not use your username.',
      }
    );
    expect(await makePasswordLogin(base, minutes(8 * 24 * 60))).toMatchObject({ status: 410 });
    expect(await getDataStore().passwordLogins.credentialByUsername(EMAIL)).toBeNull();
  });

  it('is refused for a username that is taken', async () => {
    await registered();
    expect(
      await makePasswordLogin(
        {
          inviteToken: invite,
          name: 'Someone else',
          password: 'another long password',
          invitePath: '/x',
        },
        NOW
      )
    ).toMatchObject({ ok: false, status: 409, error: 'That username is taken.' });
  });
});

describe('a password is never enough alone', () => {
  it('signs nobody in who has set no second step up', async () => {
    const { attempt } = await registered();
    expect(await finishSignIn(attempt, NOW)).toEqual({ ok: false, reason: 'no-second-step' });
  });

  it('signs the person in once an authenticator app is confirmed, and sends them back to the invite', async () => {
    const { subject, attempt } = await registered();
    const begun = await beginTotp(subject, EMAIL);
    expect(begun?.uri).toContain('otpauth://totp/Renkei:priya%40partner.test');
    expect((await getDataStore().passwordLogins.totp(subject))?.secret).not.toContain(
      begun?.secret ?? ''
    );
    expect(await confirmTotp(subject, '000000', NOW)).toBe(false);
    expect(await secondStepsOf(subject)).toEqual({ totp: false, passkeys: false });
    expect(await confirmTotp(subject, totpCode(begun?.secret ?? '', totpStepAt(NOW)), NOW)).toBe(
      true
    );
    expect(await secondStepsOf(subject)).toEqual({ totp: true, passkeys: false });

    const done = await finishSignIn(attempt, NOW);
    expect(done).toMatchObject({ ok: true, landing: `/invite/${invite}` });
    if (!done.ok) return;
    expect((await getSessionById(done.sessionId))?.subject).toBe(subject);
    // The attempt is spent.
    expect(await getDataStore().passwordLogins.attempt('anything')).toBeNull();
    expect(await finishSignIn(attempt, NOW)).toMatchObject({ ok: true });

    // And they join the project as the invite says, with the Guest role.
    expect(await joinThroughInvite(invite, subject, NOW)).toMatchObject({ role: 'contributor' });
  });

  it('asks a person who has a second step for it, after a right password', async () => {
    const { subject } = await enrolled();
    const { next, attempt } = await passwordTyped(minutes(5));
    expect(next).toBe(VERIFY_PATH);
    expect(attempt).toMatchObject({ subject, stage: 'second-step', returnPath: '/projects' });
  });

  it('keeps an app that is confirmed: a new secret cannot be put in its place', async () => {
    const { subject } = await enrolled();
    expect(await beginTotp(subject, EMAIL)).toBeNull();
  });
});

describe('the password', () => {
  it('is refused the same way for a wrong one and for an address nobody has', async () => {
    await enrolled();
    const wrong = { username: EMAIL, password: 'not the password', returnPath: null };
    expect(await checkPassword(wrong, NOW)).toEqual({ ok: false, reason: 'wrong' });
    expect(
      await checkPassword(
        { username: 'nobody@partner.test', password: PASSWORD, returnPath: null },
        NOW
      )
    ).toEqual({ ok: false, reason: 'wrong' });
  });

  it('is typed with the address in any case', async () => {
    await enrolled();
    expect(
      await checkPassword(
        { username: ' PRIYA@Partner.Test ', password: PASSWORD, returnPath: null },
        NOW
      )
    ).toMatchObject({ ok: true });
  });

  it('locks for fifteen minutes after five wrong tries in a row, the right one included', async () => {
    await enrolled();
    const wrong = { username: EMAIL, password: 'not the password', returnPath: null };
    for (let tries = 0; tries < 5; tries += 1) await checkPassword(wrong, NOW);
    const right = { username: EMAIL, password: PASSWORD, returnPath: null };
    expect(await checkPassword(right, minutes(14))).toEqual({ ok: false, reason: 'locked' });
    expect(await checkPassword(right, minutes(16))).toMatchObject({ ok: true });
  });

  it('forgets earlier wrong tries once a sign-in is finished', async () => {
    const { secret } = await enrolled();
    const wrong = { username: EMAIL, password: 'not the password', returnPath: null };
    for (let tries = 0; tries < 4; tries += 1) await checkPassword(wrong, NOW);
    const { subject, attempt } = await passwordTyped(minutes(1));
    expect(await checkTotp(subject, totpCode(secret, totpStepAt(minutes(1))), minutes(1))).toBe(
      true
    );
    await finishSignIn(attempt, minutes(1));
    await checkPassword(wrong, minutes(2));
    expect(
      await checkPassword({ username: EMAIL, password: PASSWORD, returnPath: null }, minutes(2))
    ).toMatchObject({ ok: true });
  });
});

describe('the second step', () => {
  it('takes an app’s code once, and never the same code again', async () => {
    const { subject, secret } = await enrolled();
    const at = minutes(5);
    const code = totpCode(secret, totpStepAt(at));
    expect(await checkTotp(subject, '000000', at)).toBe(false);
    expect(await checkTotp(subject, code, at)).toBe(true);
    expect(await checkTotp(subject, code, at)).toBe(false);
    // Nor the code it was set up with.
    expect(await checkTotp(subject, totpCode(secret, totpStepAt(NOW)), NOW)).toBe(false);
  });

  it('takes a recovery code once, its own person’s only', async () => {
    const { subject, recoveryCodes } = await enrolled();
    expect(recoveryCodes).toHaveLength(10);
    expect(await checkRecoveryCode('dana', recoveryCodes[0], NOW)).toBe(false);
    expect(await checkRecoveryCode(subject, recoveryCodes[0].toUpperCase(), NOW)).toBe(true);
    expect(await checkRecoveryCode(subject, recoveryCodes[0], NOW)).toBe(false);
    expect(await checkRecoveryCode(subject, 'aaaaa-aaaaa', NOW)).toBe(false);
    expect(await getDataStore().passwordLogins.recoveryCodesLeft(subject)).toBe(9);
  });

  it('ends the attempt and locks the login at the fifth wrong answer', async () => {
    await enrolled();
    const at = minutes(5);
    const { token, attempt } = await passwordTyped(at);
    for (let wrong = 1; wrong <= 4; wrong += 1) {
      expect(await secondStepFailed(attempt, at)).toBe(false);
    }
    expect(await secondStepFailed(attempt, at)).toBe(true);
    expect(await attemptOf(token, at)).toBeNull();
    expect(
      await checkPassword({ username: EMAIL, password: PASSWORD, returnPath: null }, minutes(6))
    ).toEqual({ ok: false, reason: 'locked' });
  });

  it('is waited for ten minutes, no longer', async () => {
    await enrolled();
    const { token } = await passwordTyped(minutes(5));
    expect(await attemptOf(token, minutes(14))).not.toBeNull();
    expect(await attemptOf(token, minutes(15))).toBeNull();
    expect(await attemptOf(token, minutes(14))).toBeNull();
    expect(await attemptOf(undefined, NOW)).toBeNull();
    expect(await attemptOf('not a token', NOW)).toBeNull();
  });
});

describe('a passkey', () => {
  const who = { name: 'Priya Shah', account: EMAIL };

  it('is kept when it answers the challenge handed out, for this site', async () => {
    const { subject } = await registered();
    const device = softAuthenticator();
    const options = await passkeyRegistrationOptions(subject, who, SITE);
    expect(options.rp).toEqual({ id: 'renkei.test', name: 'Renkei' });
    // On this device unless asked otherwise; on a phone, the browser shows its code to scan.
    expect(options.hints).toEqual([]);
    expect((await passkeyRegistrationOptions(subject, who, SITE, true)).hints).toEqual(['hybrid']);

    const other = device.register('a-challenge-nobody-handed-out', ORIGIN);
    expect(await addPasskey(subject, other, options.challenge, SITE, 'Laptop')).toBe(false);
    const elsewhere = device.register(options.challenge, 'https://evil.test');
    expect(await addPasskey(subject, elsewhere, options.challenge, SITE, 'Laptop')).toBe(false);
    expect(await addPasskey(subject, { id: 'junk' }, options.challenge, SITE, 'Laptop')).toBe(
      false
    );
    expect(await secondStepsOf(subject)).toEqual({ totp: false, passkeys: false });

    const made = device.register(options.challenge, ORIGIN);
    expect(await addPasskey(subject, made, options.challenge, SITE, ' Laptop ')).toBe(true);
    expect(await secondStepsOf(subject)).toEqual({ totp: false, passkeys: true });
    expect(await getDataStore().passwordLogins.passkeys(subject)).toMatchObject([
      { credentialId: device.credentialId, name: 'Laptop', transports: ['internal'] },
    ]);
    // The browser is told not to make a second one on the same device.
    const again = await passkeyRegistrationOptions(subject, who, SITE);
    expect(again.excludeCredentials).toMatchObject([{ id: device.credentialId }]);
  });

  it('is a second step: it answers a fresh challenge, and only its own person’s', async () => {
    const { subject } = await registered();
    const device = softAuthenticator();
    const made = await passkeyRegistrationOptions(subject, who, SITE);
    await addPasskey(
      subject,
      device.register(made.challenge, ORIGIN),
      made.challenge,
      SITE,
      'Laptop'
    );

    const asked = await passkeyAuthenticationOptions(subject, SITE);
    expect(asked.allowCredentials).toMatchObject([{ id: device.credentialId }]);
    const answer = device.authenticate(asked.challenge, ORIGIN);
    expect(await checkPasskey('dana', answer, asked.challenge, SITE, NOW)).toBe(false);
    expect(await checkPasskey(subject, answer, 'another-challenge', SITE, NOW)).toBe(false);
    expect(await checkPasskey(subject, answer, asked.challenge, SITE, NOW)).toBe(true);

    const stranger = softAuthenticator();
    expect(
      await checkPasskey(
        subject,
        stranger.authenticate(asked.challenge, ORIGIN),
        asked.challenge,
        SITE,
        NOW
      )
    ).toBe(false);
    expect(
      await checkPasskey(
        subject,
        device.authenticate(asked.challenge, 'https://evil.test'),
        asked.challenge,
        SITE,
        NOW
      )
    ).toBe(false);
    const [kept] = await getDataStore().passwordLogins.passkeys(subject);
    expect(kept).toMatchObject({ counter: 1, lastUsedAt: NOW });
  });
});
