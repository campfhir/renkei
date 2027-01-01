/**
 * @jest-environment node
 *
 * The password sign-in's routes, on a database of the test's own: what
 * each answers, which cookie it sets, and that nobody has a session
 * before their second step.
 */

jest.mock('@/lib/projects/project-keys', () => ({ shareProjectKey: jest.fn(async () => true) }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest, type NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { createInvite, inviteTokenOfPath } from '@/lib/invites/invites';
import { getSessionById, sessionCookieName } from '@/lib/session';
import { ATTEMPT_COOKIE } from '@/lib/sign-in/password/sign-in';
import { softAuthenticator } from '@/lib/sign-in/password/soft-authenticator';
import { totpCode, totpStepAt } from '@/lib/sign-in/password/totp';
import { setPasswordSignIn } from '@/lib/sign-in/registrations';
import { POST as enroll } from './enroll/route';
import { POST as passkeyOptions } from './passkey-options/route';
import { POST as register } from './register/route';
import { POST as signIn } from './route';
import { POST as secondStep } from './second-step/route';

useTestDataStore();

// A password is hashed at the cost a deployment hashes it at, a quarter
// of a second each on an idle machine, and a test here checks up to a
// dozen: more than Jest's five seconds on a busy one.
jest.setTimeout(30_000);

const ORIGIN = 'https://renkei.test';
const PASSWORD = 'correct horse battery';
const EMAIL = 'priya@partner.test';

type Route = (request: NextRequest) => Promise<NextResponse>;

/** One browser: it keeps the cookies the routes set, and sends them back. */
function browser(address = '203.0.113.1') {
  const jar = new Map<string, string>();
  return {
    jar,
    async post(route: Route, path: string, body?: unknown) {
      const response = await route(
        new NextRequest(`${ORIGIN}/api/auth/password${path}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': address,
            cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
          },
          body: JSON.stringify(body ?? {}),
        })
      );
      for (const cookie of response.cookies.getAll()) {
        if (cookie.value) jar.set(cookie.name, cookie.value);
        else jar.delete(cookie.name);
      }
      return { status: response.status, body: await response.json() };
    },
  };
}

let invite: string;
let address = 0;
/** A browser at an address of its own, so one test's tries are not another's. */
const fresh = () => browser(`203.0.113.${(address += 1)}`);

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  process.env.PUBLIC_BASE_URL = ORIGIN;
});

beforeEach(async () => {
  const store = getDataStore();
  await setPasswordSignIn(true, new Date());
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
    { email: EMAIL, role: 'contributor' },
    ORIGIN,
    new Date()
  );
  if (!made.ok) throw new Error(made.error);
  invite = inviteTokenOfPath(new URL(made.link).pathname) ?? '';
});

/** Priya chose a password and set an authenticator app up; her first sign-in is finished. */
async function enrolled() {
  const page = fresh();
  await page.post(register, '/register', { token: invite, name: 'Priya Shah', password: PASSWORD });
  const begun = await page.post(enroll, '/enroll', { start: 'totp' });
  const secret: string = begun.body.secret;
  const confirmed = await page.post(enroll, '/enroll', {
    totp: totpCode(secret, totpStepAt(new Date())),
  });
  await page.post(enroll, '/enroll', { finish: true });
  const codes: string[] = confirmed.body.recoveryCodes;
  return { secret, codes };
}

describe('choosing a password from an invite, then setting a second step up', () => {
  it('signs the person in only at the end, and sends them back to the invite', async () => {
    const page = fresh();
    const made = await page.post(register, '/register', {
      token: invite,
      name: 'Priya Shah',
      password: PASSWORD,
    });
    expect(made).toEqual({ status: 200, body: { next: '/sign-in/secure' } });
    expect(page.jar.has(ATTEMPT_COOKIE)).toBe(true);
    expect(page.jar.has(sessionCookieName())).toBe(false);

    // Nothing is finished before there is a second step.
    expect(await page.post(enroll, '/enroll', { finish: true })).toMatchObject({ status: 409 });
    // And there is no second step to answer with yet.
    expect(await page.post(secondStep, '/second-step', { totp: '123456' })).toMatchObject({
      status: 401,
      body: { code: 'attempt_over' },
    });
  });

  it('with an authenticator app: a secret, a first code, recovery codes, then a session', async () => {
    const page = fresh();
    await page.post(register, '/register', {
      token: invite,
      name: 'Priya Shah',
      password: PASSWORD,
    });
    const begun = await page.post(enroll, '/enroll', { start: 'totp' });
    expect(begun.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(begun.body.uri).toContain('otpauth://totp/');

    expect(await page.post(enroll, '/enroll', { totp: '000000' })).toEqual({
      status: 400,
      body: { error: 'That code is not right.' },
    });
    const confirmed = await page.post(enroll, '/enroll', {
      totp: totpCode(begun.body.secret, totpStepAt(new Date())),
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.recoveryCodes).toHaveLength(10);
    expect(page.jar.has(sessionCookieName())).toBe(false);
    // One second step is set up here; more are added once signed in.
    expect(await page.post(enroll, '/enroll', { start: 'totp' })).toMatchObject({ status: 409 });

    const done = await page.post(enroll, '/enroll', { finish: true });
    expect(done).toEqual({ status: 200, body: { next: `/invite/${invite}` } });
    expect(page.jar.has(ATTEMPT_COOKIE)).toBe(false);
    const session = await getSessionById(page.jar.get(sessionCookieName()) ?? '');
    expect((await getDataStore().identities.get(session?.subject ?? ''))?.email).toBe(EMAIL);
  });

  it('with a passkey: the browser’s answer to the challenge handed out', async () => {
    const page = fresh();
    await page.post(register, '/register', {
      token: invite,
      name: 'Priya Shah',
      password: PASSWORD,
    });
    const device = softAuthenticator();
    expect(
      await page.post(enroll, '/enroll', { passkey: device.register('never-handed-out', ORIGIN) })
    ).toMatchObject({ status: 400 });

    const asked = await page.post(passkeyOptions, '/passkey-options');
    expect(asked.body.options.rp.id).toBe('renkei.test');
    const made = await page.post(enroll, '/enroll', {
      passkey: device.register(asked.body.options.challenge, ORIGIN),
      name: 'Laptop',
    });
    expect(made.body.recoveryCodes).toHaveLength(10);
    expect(await page.post(enroll, '/enroll', { finish: true })).toMatchObject({ status: 200 });

    // Next time, the passkey is the second step.
    const later = fresh();
    expect(await later.post(signIn, '', { username: EMAIL, password: PASSWORD })).toEqual({
      status: 200,
      body: { next: '/sign-in/verify' },
    });
    const challenge = (await later.post(passkeyOptions, '/passkey-options')).body.options.challenge;
    const replayed = device.authenticate('an-older-challenge', ORIGIN);
    expect(await later.post(secondStep, '/second-step', { passkey: replayed })).toMatchObject({
      status: 401,
    });
    // A challenge is answered once: after a wrong answer a new one is asked for.
    expect(
      await later.post(secondStep, '/second-step', {
        passkey: device.authenticate(challenge, ORIGIN),
      })
    ).toMatchObject({ status: 401 });
    const again = (await later.post(passkeyOptions, '/passkey-options')).body.options.challenge;
    expect(
      await later.post(secondStep, '/second-step', { passkey: device.authenticate(again, ORIGIN) })
    ).toEqual({ status: 200, body: { next: '/' } });
    expect(later.jar.has(sessionCookieName())).toBe(true);
  });
});

describe('signing in with a password', () => {
  it('goes on to the second step, and to where the person was going after it', async () => {
    const { codes } = await enrolled();
    const page = fresh();
    const first = await page.post(signIn, '', {
      username: EMAIL,
      password: PASSWORD,
      redirect: '/projects',
    });
    expect(first).toEqual({ status: 200, body: { next: '/sign-in/verify' } });
    expect(page.jar.has(sessionCookieName())).toBe(false);

    expect(await page.post(secondStep, '/second-step', { recovery: 'aaaaa-aaaaa' })).toEqual({
      status: 401,
      body: { error: 'That code is not right.' },
    });
    const done = await page.post(secondStep, '/second-step', { recovery: codes[0] });
    expect(done).toEqual({ status: 200, body: { next: '/projects' } });
    expect(page.jar.has(sessionCookieName())).toBe(true);
    expect(page.jar.has(ATTEMPT_COOKIE)).toBe(false);
    // The attempt is spent with the sign-in.
    expect(await page.post(secondStep, '/second-step', { recovery: codes[1] })).toMatchObject({
      status: 401,
      body: { code: 'attempt_over' },
    });
  });

  it('never goes somewhere off this site afterwards', async () => {
    const { codes } = await enrolled();
    const page = fresh();
    await page.post(signIn, '', {
      username: EMAIL,
      password: PASSWORD,
      redirect: 'https://evil.test/x',
    });
    expect(await page.post(secondStep, '/second-step', { recovery: codes[0] })).toMatchObject({
      body: { next: '/' },
    });
  });

  it('says the same for a wrong password and an address nobody has, and makes both wait alike', async () => {
    await enrolled();
    const wrong = { status: 401, body: { error: 'Wrong username or password.' } };
    const wait = { status: 429, body: { error: 'Too many tries. Try again in 15 minutes.' } };
    for (const email of [EMAIL, 'nobody@partner.test']) {
      const page = fresh();
      for (let tries = 1; tries <= 4; tries += 1) {
        expect(
          await page.post(signIn, '', { username: email, password: 'not the password' })
        ).toEqual(wrong);
      }
      expect(
        await page.post(signIn, '', { username: email, password: 'not the password' })
      ).toEqual(wait);
      expect(page.jar.size).toBe(0);
    }
    // The right password waits too, now.
    expect(await fresh().post(signIn, '', { username: EMAIL, password: PASSWORD })).toEqual(wait);
  });

  it('ends the attempt at the fifth wrong second step', async () => {
    await enrolled();
    const page = fresh();
    await page.post(signIn, '', { username: EMAIL, password: PASSWORD });
    for (let tries = 1; tries <= 4; tries += 1) {
      expect(await page.post(secondStep, '/second-step', { totp: '000000' })).toMatchObject({
        status: 401,
      });
    }
    expect(await page.post(secondStep, '/second-step', { totp: '000000' })).toEqual({
      status: 429,
      body: { error: 'Too many tries. Try again in 15 minutes.', code: 'attempt_over' },
    });
    expect(page.jar.has(ATTEMPT_COOKIE)).toBe(false);
  });

  it('is not there at all while the organization has it switched off', async () => {
    await enrolled();
    await setPasswordSignIn(false, new Date());
    const page = fresh();
    expect(await page.post(signIn, '', { username: EMAIL, password: PASSWORD })).toMatchObject({
      status: 404,
    });
    expect(
      await page.post(register, '/register', { token: invite, name: 'P', password: PASSWORD })
    ).toMatchObject({ status: 404 });
    expect(await page.post(secondStep, '/second-step', { totp: '123456' })).toMatchObject({
      status: 404,
    });
  });
});
