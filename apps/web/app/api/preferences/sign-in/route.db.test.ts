/**
 * @jest-environment node
 *
 * Changing how you sign in, from Preferences, on a database of the
 * test's own: each route answers for the person signed in, on a recent
 * sign-in, and the link to another provider is started only by them.
 */

const current: { session: unknown } = { session: null };
jest.mock('@/lib/session', () => ({
  ...jest.requireActual<object>('@/lib/session'),
  getSessionFromCookies: jest.fn(async () => current.session),
  getSessionFromRequest: jest.fn(async () => current.session),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { hashPassword } from '@/lib/sign-in/password/passwords';
import { softAuthenticator } from '@/lib/sign-in/password/soft-authenticator';
import { totpCode, totpStepAt } from '@/lib/sign-in/password/totp';
import { PASSWORD_ISSUER, PASSWORD_PROVIDER } from '@/lib/sign-in/providers';
import { saveSignInRegistration, setPasswordSignIn } from '@/lib/sign-in/registrations';
import { POST as resetLink } from '../../admin/access/[subject]/password-reset/route';
import { POST as reset } from '../../auth/password/reset/route';
import { POST as link } from '../../auth/link/route';
import { GET as start } from '../../auth/sign-in/[provider]/route';
import { DELETE as removeLogin } from './logins/[loginId]/route';
import { DELETE as removePasskey } from './passkeys/[passkeyId]/route';
import { POST as passkeys } from './passkeys/route';
import { POST as password, PUT as firstPassword } from './password/route';
import { POST as recoveryCodes } from './recovery-codes/route';
import { GET } from './route';
import { DELETE as removeTotp, POST as totp } from './totp/route';

useTestDataStore();

const ORIGIN = 'https://renkei.example.test';
const BASE = `${ORIGIN}/api/preferences/sign-in`;
const PASSWORD = 'correct horse battery';
const EMAIL = 'ann@partner.test';

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  process.env.PUBLIC_BASE_URL = ORIGIN;
});

const signIn = (subject: string, minutesAgo = 0, permissions: string[] = []) => {
  current.session = {
    id: randomUUID(),
    subject,
    roles: [],
    permissions,
    createdAt: new Date(Date.now() - minutesAgo * 60_000),
    expiresAt: new Date(Date.now() + 3_600_000),
    actor: { subject, displayName: 'Ann', email: EMAIL, label: `Ann (${EMAIL})` },
  };
};

const post = (path: string, body?: unknown, cookie?: string) =>
  new NextRequest(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

let loginId: string;

beforeEach(async () => {
  const store = getDataStore();
  const login = await store.logins.createIfAbsent({
    id: randomUUID(),
    subject: 'ann',
    provider: PASSWORD_PROVIDER,
    issuer: PASSWORD_ISSUER,
    externalId: EMAIL,
    email: EMAIL,
  });
  loginId = login.id;
  await store.passwordLogins.createCredential({
    loginId,
    username: EMAIL,
    passwordHash: await hashPassword(PASSWORD),
  });
  signIn('ann');
});

/** Ann sets an authenticator app up through the route; the secret it took. */
async function appSetUp() {
  const begun = await (await totp(post('/totp', { start: true }))).json();
  const confirmed = await totp(
    post('/totp', { totp: totpCode(begun.secret, totpStepAt(new Date())) })
  );
  return { secret: String(begun.secret), confirmed: await confirmed.json() };
}

describe('changing how you sign in', () => {
  it('is for someone signed in, recently', async () => {
    current.session = null;
    expect((await GET()).status).toBe(401);
    expect((await removeTotp()).status).toBe(401);

    signIn('ann', 20);
    expect((await GET()).status).toBe(200);
    for (const response of [
      await removeTotp(),
      await recoveryCodes(),
      await totp(post('/totp', { start: true })),
      await passkeys(post('/passkeys', { options: true })),
      await password(post('/password', { current: PASSWORD, next: 'another long password' })),
      await removeLogin(post(`/logins/${loginId}`), { params: Promise.resolve({ loginId }) }),
    ]) {
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('reauthentication_required');
    }
  });

  it('shows your logins and what could be linked', async () => {
    await saveSignInRegistration(
      { provider: 'google', clientId: 'g', clientSecret: 's', enabled: true },
      new Date()
    );
    expect(await (await GET()).json()).toMatchObject({
      methods: { logins: [{ provider: 'password', name: EMAIL }], password: true, totp: false },
      linkable: ['google'],
    });
  });

  it('sets an app up with its first code, and hands out recovery codes once', async () => {
    const { confirmed } = await appSetUp();
    expect(confirmed.methods).toMatchObject({ totp: true, recoveryCodesLeft: 10 });
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect((await totp(post('/totp', { start: true }))).status).toBe(409);

    const fresh = await (await recoveryCodes()).json();
    expect(fresh.recoveryCodes).toHaveLength(10);
    expect(fresh.recoveryCodes).not.toEqual(confirmed.recoveryCodes);
  });

  it('refuses a wrong first code, and no app is on', async () => {
    await totp(post('/totp', { start: true }));
    expect((await totp(post('/totp', { totp: '000000' }))).status).toBe(400);
    expect((await (await GET()).json()).methods.totp).toBe(false);
  });

  it('adds a passkey against the challenge it handed out, and keeps the last second step', async () => {
    const device = softAuthenticator();
    const asked = await passkeys(post('/passkeys', { options: true }));
    const challenge = asked.cookies.get('renkei_passkey')?.value ?? '';
    const { options } = await asked.json();
    expect(options.challenge).toBe(challenge);

    const passkey = device.register(challenge, ORIGIN);
    expect((await passkeys(post('/passkeys', { passkey, name: 'Laptop' }))).status).toBe(400);
    const added = await passkeys(
      post('/passkeys', { passkey, name: 'Laptop' }, `renkei_passkey=${challenge}`)
    );
    const body = await added.json();
    expect(body.methods.passkeys).toMatchObject([{ name: 'Laptop' }]);
    expect(body.recoveryCodes).toHaveLength(10);
    expect(added.cookies.get('renkei_passkey')?.value).toBe('');

    const passkeyId = body.methods.passkeys[0].id;
    const remove = () =>
      removePasskey(post(`/passkeys/${passkeyId}`), { params: Promise.resolve({ passkeyId }) });
    const refused = await remove();
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(
      'A password needs a second step. Add another one first.'
    );

    await appSetUp();
    expect((await (await remove()).json()).methods).toMatchObject({ passkeys: [], totp: true });
    expect((await removeTotp()).status).toBe(409);
  });

  it('changes the password for someone who knows the current one', async () => {
    const wrong = await password(
      post('/password', { current: 'no', next: 'another long password' })
    );
    expect(wrong.status).toBe(403);
    expect((await password(post('/password', { current: PASSWORD }))).status).toBe(400);
    const changed = await password(
      post('/password', { current: PASSWORD, next: 'another long password' })
    );
    expect(changed.status).toBe(200);
    const credential = await getDataStore().passwordLogins.credentialOf('ann');
    expect(credential?.passwordHash).not.toContain(PASSWORD);
  });

  it('keeps your only login', async () => {
    const response = await removeLogin(post(`/logins/${loginId}`), {
      params: Promise.resolve({ loginId }),
    });
    expect(response.status).toBe(409);
    expect(await getDataStore().logins.listForSubject('ann')).toHaveLength(1);
  });
});

describe('starting a link to another provider', () => {
  const linkForm = (provider: string) =>
    link(
      new NextRequest(`${ORIGIN}/api/auth/link`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `provider=${provider}`,
      })
    );
  const startWith = (cookie?: string) =>
    start(
      new NextRequest(`${ORIGIN}/api/auth/sign-in/google?redirect=%2Fpreferences%2Fsecurity`, {
        headers: cookie ? { cookie } : {},
      }),
      { params: Promise.resolve({ provider: 'google' }) }
    );
  const pendingOf = async (response: Response) => {
    const state = new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '';
    return getDataStore().pendingSignins.findByState(state);
  };

  beforeEach(async () => {
    await saveSignInRegistration(
      { provider: 'google', clientId: 'g', clientSecret: 's', enabled: true },
      new Date()
    );
  });

  it('marks the browser and leaves for the provider, filed under the person, who stays signed in', async () => {
    const pressed = await linkForm('google');
    expect(pressed.status).toBe(303);
    expect(new URL(pressed.headers.get('location') ?? '').pathname).toBe(
      '/api/auth/sign-in/google'
    );
    expect(pressed.cookies.get('renkei_link')?.value).toBe('google');

    const left = await startWith('renkei_link=google');
    expect(await pendingOf(left)).toMatchObject({
      provider: 'sign-in-link:google',
      subject: 'ann',
    });
    expect(left.cookies.get('renkei_session')).toBeUndefined();
    expect(left.cookies.get('oidc_redirect')?.value).toBe('/preferences/security');
    expect(left.cookies.get('renkei_link')?.value).toBe('');
  });

  it('without the mark, the same address is an ordinary sign-in that links nothing', async () => {
    const left = await startWith();
    expect(await pendingOf(left)).toMatchObject({ provider: 'sign-in:google', subject: null });
  });

  it('with the mark but nobody signed in, or an old sign-in, is an ordinary sign-in too', async () => {
    current.session = null;
    expect((await pendingOf(await startWith('renkei_link=google')))?.subject).toBeNull();
    signIn('ann', 20);
    expect((await pendingOf(await startWith('renkei_link=google')))?.subject).toBeNull();
  });

  it('is refused on an old sign-in, for a provider not offered, and with nobody signed in', async () => {
    const landed = (response: Response) => {
      const url = new URL(response.headers.get('location') ?? '');
      return `${url.pathname}${url.search}`;
    };
    expect(landed(await linkForm('github'))).toBe('/preferences/security?link=unavailable');
    signIn('ann', 20);
    const stale = await linkForm('google');
    // Sent to sign in again, and back to where Link is pressed.
    expect(landed(stale)).toBe('/api/auth/oidc/login?redirect=%2Fpreferences%2Fsecurity&fresh=1');
    expect(stale.cookies.get('renkei_link')).toBeUndefined();
    current.session = null;
    expect(landed(await linkForm('google'))).toContain('/sign-in');
  });
});

describe('a first password and a forgotten one', () => {
  const put = (body: unknown) =>
    new NextRequest(`${BASE}/password`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  beforeEach(async () => {
    await setPasswordSignIn(true, new Date());
  });

  it('a first password is for someone with a second step, where passwords are offered', async () => {
    const store = getDataStore();
    await store.identities.upsert({
      subject: 'cy',
      email: 'cy@gmail.test',
      displayName: 'Cy',
      idpGroups: [],
    });
    await store.logins.createIfAbsent({
      id: randomUUID(),
      subject: 'cy',
      provider: 'google',
      issuer: 'https://accounts.google.com',
      externalId: '1001',
      email: 'cy@gmail.test',
    });
    signIn('cy');
    const early = await firstPassword(put({ username: 'Cy@Gmail.test', password: PASSWORD }));
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe('Add a passkey or an authenticator app first.');

    await appSetUp();
    const added = await firstPassword(put({ username: 'Cy@Gmail.test', password: PASSWORD }));
    expect((await added.json()).methods).toMatchObject({ password: true, totp: true });

    await setPasswordSignIn(false, new Date());
    expect(
      (await firstPassword(put({ username: 'Cy@Gmail.test', password: PASSWORD }))).status
    ).toBe(404);
  });

  it('an administrator makes a reset link, and its holder chooses a new password without being signed in', async () => {
    const link = (subject: string) =>
      resetLink(post('/x'), { params: Promise.resolve({ subject }) });
    signIn('admin');
    expect((await link('ann')).status).toBe(401);
    signIn('admin', 20, ['organization.people']);
    expect((await link('ann')).status).toBe(403);
    signIn('admin', 0, ['organization.people']);
    expect((await link('admin')).status).toBe(400);
    expect((await link('nobody')).status).toBe(404);
    const made = await (await link('ann')).json();
    const token = String(made.link).split('/').pop();
    expect(made.link).toContain(`${ORIGIN}/sign-in/reset/`);

    current.session = null;
    const choose = (body: unknown) =>
      reset(
        new NextRequest(`${ORIGIN}/api/auth/password/reset`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      );
    expect((await choose({ token, password: 'short' })).status).toBe(400);
    const chosen = await choose({ token, password: 'another long password' });
    expect(await chosen.json()).toEqual({ next: '/sign-in' });
    expect(chosen.cookies.get('renkei_session')).toBeUndefined();
    expect((await choose({ token, password: 'yet another password' })).status).toBe(410);

    await setPasswordSignIn(false, new Date());
    expect((await choose({ token, password: 'another long password' })).status).toBe(404);
  });
});
