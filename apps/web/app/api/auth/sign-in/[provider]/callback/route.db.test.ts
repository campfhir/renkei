/**
 * @jest-environment node
 *
 * A provider's answer to a sign-in, on a database of the test's own: who
 * is signed in, and everything that signs nobody in. What the provider
 * itself says (the code exchanged, the token's signature and claims) is
 * lib/sign-in/external.test.ts's; here it is answered outright.
 */

jest.mock('@/lib/sign-in/external', () => ({
  accountFromOidc: jest.fn(),
  accountFromGithub: jest.fn(),
}));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));
jest.mock('@/lib/projects/project-keys', () => ({ shareProjectKey: jest.fn(async () => true) }));

import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { vouchForEmail } from '@/lib/email-verification';
import { createInvite, inviteTokenOfPath } from '@/lib/invites/invites';
import { createSession, sessionCookieName } from '@/lib/session';
import { saveSignInRegistration } from '@/lib/sign-in/registrations';
import { GET } from './route';

const external = jest.requireMock<{ accountFromOidc: jest.Mock; accountFromGithub: jest.Mock }>(
  '@/lib/sign-in/external'
);

const GOOGLE = { provider: 'google', issuer: 'https://accounts.google.com', externalId: '1001' };
const GUEST_ROLE = '00000000-0000-4000-8000-00000000c0de';

useTestDataStore();

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
  process.env.PUBLIC_BASE_URL = 'https://renkei.example.test';
});

async function pendingState(
  provider: string | null = 'sign-in:google',
  minutes = 10,
  subject: string | null = null
) {
  const state = randomUUID();
  await getDataStore().pendingSignins.create({
    id: randomUUID(),
    state,
    nonce: 'nonce-1',
    provider,
    subject,
    codeVerifier: 'v'.repeat(43),
    expiresAt: new Date(Date.now() + minutes * 60_000),
  });
  return state;
}

function answer(
  state: string,
  options: {
    provider?: string;
    cookie?: string | null;
    query?: string;
    returnTo?: string;
    session?: string;
  } = {}
) {
  const provider = options.provider ?? 'google';
  const cookie = options.cookie === undefined ? state : options.cookie;
  const cookies = [
    ...(cookie ? [`oidc_state=${cookie}`] : []),
    ...(options.returnTo ? [`oidc_redirect=${encodeURIComponent(options.returnTo)}`] : []),
    ...(options.session ? [`${sessionCookieName()}=${options.session}`] : []),
  ];
  return GET(
    new NextRequest(
      `https://renkei.example.test/api/auth/sign-in/${provider}/callback?${options.query ?? `code=c-1&state=${state}`}`,
      { headers: cookies.length ? { cookie: cookies.join('; ') } : {} }
    ),
    { params: Promise.resolve({ provider }) }
  );
}

const sessionsOf = async (subject: string) =>
  (await getDataStore().sessions.latestRolesOf(subject)) !== null;
const landedOn = (response: Response) => {
  const url = new URL(response.headers.get('location') ?? 'https://none.test');
  return `${url.pathname}${url.search}`;
};

beforeEach(async () => {
  jest.clearAllMocks();
  await saveSignInRegistration(
    { provider: 'google', clientId: 'g-client', clientSecret: 'g-secret', enabled: true },
    new Date()
  );
  external.accountFromOidc.mockResolvedValue({
    ok: true,
    found: { account: GOOGLE, email: 'ann@gmail.test', name: 'Ann' },
  });
});

describe('a sign-in through Google, Microsoft or GitHub', () => {
  it('signs in the person who holds the account as a login, with no roles, where they were going', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'ann',
      ...GOOGLE,
      email: null,
    });
    const state = await pendingState();
    const response = await answer(state, { returnTo: '/projects' });

    expect(response.status).toBe(307);
    expect(landedOn(response)).toBe('/projects');
    expect(response.cookies.get('renkei_session')?.value).toBeTruthy();
    expect(await getDataStore().sessions.latestRolesOf('ann')).toEqual([]);
    const [login] = await getDataStore().logins.listForSubject('ann');
    expect(login.email).toBe('ann@gmail.test');
    expect(login.lastUsedAt).not.toBeNull();

    expect(external.accountFromOidc).toHaveBeenCalledWith(
      'google',
      expect.objectContaining({
        code: 'c-1',
        clientId: 'g-client',
        clientSecret: 'g-secret',
        nonce: 'nonce-1',
        codeVerifier: 'v'.repeat(43),
        redirectUri: 'https://renkei.example.test/api/auth/sign-in/google/callback',
      })
    );
  });

  it('an account nobody was given is nobody, though its address is a member’s', async () => {
    await getDataStore().identities.upsert({
      subject: 'ann',
      email: 'ann@gmail.test',
      displayName: 'Ann',
      idpGroups: [],
    });
    const state = await pendingState();
    const response = await answer(state);

    expect(landedOn(response)).toBe('/sign-in?problem=no-account');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(await sessionsOf('ann')).toBe(false);
  });

  it('a state is spent by its first answer', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'ann',
      ...GOOGLE,
      email: null,
    });
    const state = await pendingState();
    expect((await answer(state)).status).toBe(307);
    expect((await answer(state)).status).toBe(400);
  });

  it('refuses an answer in a browser that did not start the sign-in', async () => {
    const state = await pendingState();
    const response = await answer(state, { cookie: 'another-state' });
    expect(response.status).toBe(400);
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it("refuses a connector's round trip, the organization's, and another provider's", async () => {
    for (const provider of ['github', null, 'sign-in:github']) {
      const state = await pendingState(provider);
      expect((await answer(state)).status).toBe(400);
    }
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it('sends a person who took too long back to try again', async () => {
    const state = await pendingState('sign-in:google', -1);
    expect(landedOn(await answer(state))).toBe('/sign-in?problem=expired');
  });

  it('signs nobody in when the provider’s answer does not check out', async () => {
    external.accountFromOidc.mockResolvedValue({ ok: false, reason: 'nonce mismatch' });
    const state = await pendingState();
    const response = await answer(state);
    expect(landedOn(response)).toBe('/sign-in?problem=failed');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
  });

  it('signs nobody in through a provider that has been switched off', async () => {
    await saveSignInRegistration(
      { provider: 'google', clientId: 'g-client', enabled: false },
      new Date()
    );
    const state = await pendingState();
    expect(landedOn(await answer(state))).toBe('/sign-in?problem=unavailable');
    expect(external.accountFromOidc).not.toHaveBeenCalled();
  });

  it('a person who says no at the provider is back at the sign-in page', async () => {
    const state = await pendingState();
    const response = await answer(state, { query: `error=access_denied&state=${state}` });
    expect(landedOn(response)).toBe('/sign-in?problem=cancelled');
    expect(await getDataStore().pendingSignins.findByState(state)).toBeNull();
  });

  it('is not there for a provider the app does not know', async () => {
    const state = await pendingState();
    expect((await answer(state, { provider: 'okta' })).status).toBe(404);
  });
});

describe('a sign-in that left from an invite’s page', () => {
  /** A project of Dana’s, and the path of an invite onto it. */
  async function invitePage(now = new Date()) {
    const store = getDataStore();
    const id = await store.projects.create({
      ownerSubject: 'dana',
      name: 'Website relaunch',
      goal: null,
      targetDate: null,
      members: [{ subject: 'dana', role: 'manager', note: null }],
      milestones: [],
    });
    await getDataStore().roles.create({
      id: GUEST_ROLE,
      name: 'Partner',
      permissions: ['projects.use', 'project.read', 'project.ask', 'project.vote'],
      by: 'dana',
      at: now,
    });
    const made = await createInvite(
      { subject: 'dana', project: { id, name: 'Website relaunch' } },
      { email: 'someone@partner.test', role: 'stakeholder', roleIds: [GUEST_ROLE] },
      'https://renkei.example.test',
      now
    );
    if (!made.ok) throw new Error(made.error);
    return { projectId: id, path: new URL(made.link).pathname };
  }

  it('makes an account nobody has a new external person, on the project, with the invite’s roles', async () => {
    const store = getDataStore();
    const { projectId, path } = await invitePage();
    const response = await answer(await pendingState(), { returnTo: path });

    expect(landedOn(response)).toBe(`/projects/${projectId}`);
    expect(response.cookies.get('renkei_session')?.value).toBeTruthy();
    const login = await store.logins.find(GOOGLE);
    const subject = login!.subject;
    expect(await store.identities.get(subject)).toMatchObject({ displayName: 'Ann' });
    expect(await store.identities.externalSubjects()).toEqual([subject]);
    expect(await store.projects.member(projectId, subject)).toMatchObject({ role: 'stakeholder' });
    // They hold the invite's role, and nothing of it until their email is proven.
    const permissions = async () =>
      (await store.sessions.find(response.cookies.get('renkei_session')!.value))?.permissions;
    expect(await permissions()).toEqual([]);
    expect(await vouchForEmail(subject, new Date())).toBe('verified');
    expect(await permissions()).toEqual([
      'project.ask',
      'project.read',
      'project.vote',
      'projects.use',
    ]);
  });

  it('puts a person who already has the account on the project as themselves', async () => {
    const store = getDataStore();
    await store.logins.createIfAbsent({ id: randomUUID(), subject: 'ann', ...GOOGLE, email: null });
    const { projectId, path } = await invitePage();
    const response = await answer(await pendingState(), { returnTo: path });

    expect(landedOn(response)).toBe(`/projects/${projectId}`);
    expect(await store.projects.member(projectId, 'ann')).toMatchObject({ role: 'stakeholder' });
    expect(await store.identities.externalSubjects()).toEqual([]);
  });

  it('works once: the next account to follow the link is turned away', async () => {
    const { path } = await invitePage();
    await answer(await pendingState(), { returnTo: path });
    external.accountFromOidc.mockResolvedValue({
      ok: true,
      found: { account: { ...GOOGLE, externalId: '2002' }, email: 'eve@gmail.test', name: 'Eve' },
    });
    const response = await answer(await pendingState(), { returnTo: path });

    expect(landedOn(response)).toBe(
      `/sign-in?redirect=${encodeURIComponent(path)}&problem=no-account`
    );
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(await getDataStore().logins.find({ ...GOOGLE, externalId: '2002' })).toBeNull();
  });

  it('turns an unknown account away from an expired link, and from a link nobody made', async () => {
    const old = await invitePage(new Date(Date.now() - 8 * 86_400_000));
    for (const path of [old.path, `/invite/${'x'.repeat(43)}`]) {
      const response = await answer(await pendingState(), { returnTo: path });
      expect(landedOn(response)).toContain('problem=no-account');
      expect(response.cookies.get('renkei_session')).toBeUndefined();
    }
    expect(inviteTokenOfPath(old.path)).not.toBeNull();
    expect(await getDataStore().logins.find(GOOGLE)).toBeNull();
  });
});

describe('an account linked from Preferences', () => {
  const signedIn = async (subject: string) => {
    const made = await createSession(subject, [], 3600);
    if (!made.ok) throw new Error('no session');
    return made.val.id;
  };
  const link = (subject: string) => pendingState('sign-in-link:google', 10, subject);

  it('becomes one more login of the person who started it, who stays signed in as they were', async () => {
    const session = await signedIn('ann');
    const response = await answer(await link('ann'), { session });

    expect(landedOn(response)).toBe('/preferences/security?link=linked');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(await getDataStore().logins.find(GOOGLE)).toMatchObject({
      subject: 'ann',
      email: 'ann@gmail.test',
    });
  });

  it('is not linked when it is someone else’s login, and nobody is signed in as them', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'bob',
      ...GOOGLE,
      email: null,
    });
    const session = await signedIn('ann');
    const response = await answer(await link('ann'), { session });

    expect(landedOn(response)).toBe('/preferences/security?link=taken');
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect((await getDataStore().logins.find(GOOGLE))?.subject).toBe('bob');
    expect(await getDataStore().logins.listForSubject('ann')).toEqual([]);
  });

  it('is linked to nobody when the person who started it is no longer the one signed in', async () => {
    const state = await link('ann');
    expect(landedOn(await answer(state))).toBe('/preferences/security?link=failed');
    const other = await link('ann');
    const response = await answer(other, { session: await signedIn('bob') });
    expect(landedOn(response)).toBe('/preferences/security?link=failed');
    expect(await getDataStore().logins.find(GOOGLE)).toBeNull();
  });

  it('never signs anyone in: a link’s state with no session is not a sign-in', async () => {
    await getDataStore().logins.createIfAbsent({
      id: randomUUID(),
      subject: 'ann',
      ...GOOGLE,
      email: null,
    });
    const response = await answer(await link('ann'));
    expect(response.cookies.get('renkei_session')).toBeUndefined();
    expect(await sessionsOf('ann')).toBe(false);
  });

  it('said no to at the provider links nothing', async () => {
    const state = await link('ann');
    const response = await answer(state, {
      session: await signedIn('ann'),
      query: `error=access_denied&state=${state}`,
    });
    expect(landedOn(response)).toBe('/preferences/security?link=cancelled');
    expect(await getDataStore().logins.find(GOOGLE)).toBeNull();
  });
});
