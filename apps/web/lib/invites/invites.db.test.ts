/**
 * @jest-environment node
 *
 * Inviting someone from outside onto a project, on a database of the
 * test's own: whom an invite may be for, what a link does once and never
 * twice, which roles it gives, and who a person arriving through one is.
 * Who may make one is the routes' (app/api/admin/invites).
 */

jest.mock('@/lib/projects/project-keys', () => ({ shareProjectKey: jest.fn(async () => true) }));

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { copyLink, useInviteDelivery, type InviteToDeliver } from './delivery';
import {
  createInvite,
  inviteTokenOfPath,
  joinThroughInvite,
  openInvite,
  personForInvitedAccount,
  renewInvite,
  revokeInvite,
  type Inviter,
} from './invites';

const keys = jest.requireMock<{ shareProjectKey: jest.Mock }>('@/lib/projects/project-keys');

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const ORIGIN = 'https://renkei.test';
const GOOGLE = { provider: 'google', issuer: 'https://accounts.google.com', externalId: '1001' };

let manager: Inviter;

beforeEach(async () => {
  jest.clearAllMocks();
  useInviteDelivery(copyLink);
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
    members: [
      { subject: 'dana', role: 'manager', note: null },
      { subject: 'omar', role: 'contributor', note: null },
    ],
    milestones: [],
  });
  manager = { subject: 'dana', project: { id, name: 'Website relaunch' } };
});

/** An invite, and the token of its link. */
async function invited(role = 'contributor', at = NOW, roleIds?: string[]) {
  const made = await createInvite(
    manager,
    { email: 'priya@partner.test', role, roleIds },
    ORIGIN,
    at
  );
  if (!made.ok) throw new Error(made.error);
  const token = inviteTokenOfPath(new URL(made.link).pathname);
  if (!token) throw new Error('the link is not an invite’s');
  return { ...made, token };
}

describe('making an invite', () => {
  it('gives a link good for seven days, and stores no token', async () => {
    const made = await invited();
    expect(made.link).toBe(`${ORIGIN}/invite/${made.token}`);
    expect(made.invite).toMatchObject({
      email: 'priya@partner.test',
      role: 'contributor',
      expiresAt: days(7).toISOString(),
      expired: false,
    });
    const [row] = await getDataStore().projectInvites.listOpenForProject(manager.project.id);
    expect(JSON.stringify(row)).not.toContain(made.token);
  });

  it.each([
    ['a manager', { email: 'a@b.test', role: 'manager' }],
    ['a product owner', { email: 'a@b.test', role: 'product_owner' }],
    ['no role', { email: 'a@b.test' }],
    ['no address', { email: 'not an address', role: 'follower' }],
    [
      'a role there is not',
      { email: 'a@b.test', role: 'follower', roleIds: ['00000000-0000-4000-8000-00000000dead'] },
    ],
    ['nothing', null],
  ])('refuses %s', async (_what, body) => {
    expect(await createInvite(manager, body, ORIGIN, NOW)).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(await getDataStore().projectInvites.listOpen()).toEqual([]);
  });
});

describe('delivering an invite', () => {
  it('hands the link to whatever delivers invites, and says when it was sent', async () => {
    const sent: InviteToDeliver[] = [];
    useInviteDelivery({
      name: 'test',
      deliver: async (invite) => {
        sent.push(invite);
        return { delivered: true };
      },
    });
    const made = await invited('stakeholder');
    expect(made.delivered).toBe(true);
    expect(sent).toEqual([
      {
        email: 'priya@partner.test',
        link: made.link,
        projectName: 'Website relaunch',
        roleLabel: 'Stakeholder',
        invitedBy: 'Dana Whitfield',
        expiresAt: days(7),
      },
    ]);
  });

  it('still makes the invite when delivery fails: the manager passes the link on', async () => {
    useInviteDelivery({ name: 'broken', deliver: () => Promise.reject(new Error('down')) });
    const made = await invited();
    expect(made.delivered).toBe(false);
    expect(await openInvite(made.token, NOW)).not.toBeNull();
  });

  it('sends nothing until a delivery is set up', async () => {
    expect((await invited()).delivered).toBe(false);
  });
});

describe('an invite’s link', () => {
  it('shows the project and who asked, to whoever holds it', async () => {
    const { token } = await invited('follower');
    expect(await openInvite(token, NOW)).toMatchObject({
      projectName: 'Website relaunch',
      invitedBy: 'Dana Whitfield',
      invite: { role: 'follower' },
    });
  });

  it('puts the person on the project in the invite’s role, once', async () => {
    const { token } = await invited('stakeholder');
    const joined = await joinThroughInvite(token, 'priya', days(1));
    expect(joined).toMatchObject({ ok: true, role: 'stakeholder', already: false });
    expect(await getDataStore().projects.member(manager.project.id, 'priya')).toMatchObject({
      role: 'stakeholder',
      addedBy: 'dana',
    });
    expect(keys.shareProjectKey).toHaveBeenCalledWith(expect.anything(), 'dana', 'priya');

    expect(await joinThroughInvite(token, 'someone-else', days(1))).toEqual({ ok: false });
    expect(await openInvite(token, days(1))).toBeNull();
  });

  it('gives the person the roles the invite names, beside any they hold', async () => {
    const roles = getDataStore().roles;
    const role = async (name: string, permissions: string[]) => {
      const id = randomUUID();
      await roles.create({ id, name, permissions, by: 'root', at: NOW });
      return id;
    };
    const guest = await role('Guest of a project', ['projects.use', 'project.read']);
    const reader = await role('Reader', ['library.use']);
    const first = await invited('contributor', NOW, [guest]);
    expect(first.invite.roleIds).toEqual([guest]);
    await joinThroughInvite(first.token, 'priya', NOW);
    expect(await roles.permissionsOf('priya')).toEqual(['project.read', 'projects.use']);

    await roles.give({ subject: 'lee', roleIds: [reader], by: 'root', at: NOW });
    const second = await invited('contributor', NOW, [guest]);
    await joinThroughInvite(second.token, 'lee', NOW);
    expect((await roles.ofPerson('lee')).map((held) => held.roleId).sort()).toEqual(
      [guest, reader].sort()
    );
  });

  it('gives nothing when the invite names no role, or its role is gone by then', async () => {
    const roles = getDataStore().roles;
    const plain = await invited();
    await joinThroughInvite(plain.token, 'priya', NOW);
    expect(await roles.ofPerson('priya')).toEqual([]);

    const gone = randomUUID();
    await roles.create({ id: gone, name: 'Short-lived', permissions: [], by: 'root', at: NOW });
    const second = await invited('follower', NOW, [gone]);
    await roles.remove(gone);
    expect(await joinThroughInvite(second.token, 'lee', NOW)).toMatchObject({ ok: true });
    expect(await roles.ofPerson('lee')).toEqual([]);
  });

  it('leaves someone already on the project as they are, and stays good', async () => {
    const { token } = await invited('follower');
    expect(await joinThroughInvite(token, 'omar', NOW)).toMatchObject({
      ok: true,
      role: 'contributor',
      already: true,
    });
    expect(await openInvite(token, NOW)).not.toBeNull();
  });

  it('stops working after seven days', async () => {
    const { token } = await invited();
    expect(await openInvite(token, days(6))).not.toBeNull();
    expect(await openInvite(token, days(7))).toBeNull();
    expect(await joinThroughInvite(token, 'priya', days(7))).toEqual({ ok: false });
    expect(await getDataStore().projects.member(manager.project.id, 'priya')).toBeNull();
  });

  it('opens nothing for a token nobody made', async () => {
    expect(await openInvite('x'.repeat(43), NOW)).toBeNull();
    expect(inviteTokenOfPath('/invite/short')).toBeNull();
    expect(inviteTokenOfPath('/projects/1')).toBeNull();
  });
});

describe('a new link', () => {
  it('ends the old one and runs another seven days, for an expired invite too', async () => {
    const old = await invited();
    const renewed = await renewInvite(manager, old.invite.id, ORIGIN, days(9));
    if (!renewed.ok) throw new Error(renewed.error);
    expect(renewed.invite).toMatchObject({ expired: false, expiresAt: days(16).toISOString() });
    expect(await openInvite(old.token, days(9))).toBeNull();
    const token = inviteTokenOfPath(new URL(renewed.link).pathname)!;
    expect(await joinThroughInvite(token, 'priya', days(9))).toMatchObject({ ok: true });
  });

  it('is not made for an invite of another project, or a taken one', async () => {
    const { invite, token } = await invited();
    const elsewhere = {
      ...manager,
      project: { id: '00000000-0000-4000-8000-00000000beef', name: 'x' },
    };
    expect(await renewInvite(elsewhere, invite.id, ORIGIN, NOW)).toMatchObject({ status: 404 });
    await joinThroughInvite(token, 'priya', NOW);
    expect(await renewInvite(manager, invite.id, ORIGIN, NOW)).toMatchObject({ status: 404 });
  });
});

describe('ending an invite', () => {
  it('is for one project’s, or for any', async () => {
    const one = await invited();
    const two = await invited();
    expect(
      await revokeInvite(one.invite.id, '00000000-0000-4000-8000-00000000beef', 'dana', NOW)
    ).toBeNull();
    expect(await revokeInvite(one.invite.id, manager.project.id, 'dana', NOW)).toMatchObject({
      email: 'priya@partner.test',
    });
    expect(await revokeInvite(two.invite.id, null, 'root', NOW)).not.toBeNull();
    expect(await openInvite(one.token, NOW)).toBeNull();
    expect(await joinThroughInvite(two.token, 'priya', NOW)).toEqual({ ok: false });
    expect(await revokeInvite(one.invite.id, null, 'root', NOW)).toBeNull();
  });
});

describe('an account that arrives through an invite', () => {
  it('becomes a new person, marked external, with that account as their login', async () => {
    const store = getDataStore();
    const subject = await personForInvitedAccount(GOOGLE, 'priya@gmail.test', 'Priya Shah', NOW);
    expect(await store.identities.get(subject)).toMatchObject({
      email: 'priya@gmail.test',
      displayName: 'Priya Shah',
    });
    expect(await store.identities.externalSubjects()).toEqual([subject]);
    expect((await store.logins.find(GOOGLE))?.subject).toBe(subject);
  });

  it('is not joined to a member who has the same address', async () => {
    const subject = await personForInvitedAccount(GOOGLE, 'dana@acme.test', 'Dana', NOW);
    expect(subject).not.toBe('dana');
    expect(await getDataStore().logins.listForSubject('dana')).toEqual([]);
  });

  it('is the person who already has the account, when somebody does', async () => {
    const first = await personForInvitedAccount(GOOGLE, null, null, NOW);
    expect(await personForInvitedAccount(GOOGLE, null, null, NOW)).toBe(first);
    expect((await getDataStore().identities.get(first))?.displayName).toBe('Guest');
  });
});
