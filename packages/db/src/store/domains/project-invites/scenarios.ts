import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const PORTAL = id(1);
const MOVE = id(2);
const INVITE = {
  open: id(11),
  older: id(12),
  expired: id(13),
  taken: id(14),
  revoked: id(15),
  move: id(16),
};
const at = (day: number) => new Date(Date.UTC(2030, 0, day));

const project = (projectId: string, name: string) => ({
  id: projectId,
  owner_subject: 'ann',
  name,
  goal: `${name} goal`,
  target_date: '2030-03-12',
  created_at: at(1),
  updated_at: at(1),
});

const invite = (inviteId: string, projectId: string, email: string, day: number, more = {}) => ({
  id: inviteId,
  project_id: projectId,
  email,
  role: 'contributor',
  token_hash: `hash-${inviteId.slice(-2)}`,
  invited_by: 'ann',
  created_at: at(day),
  expires_at: at(day + 7),
  ...more,
});

const fixture = {
  projects: [project(PORTAL, 'Portal'), project(MOVE, 'Move')],
  project_invites: [
    invite(INVITE.older, PORTAL, 'bo@partner.test', 8, { role: 'follower' }),
    invite(INVITE.open, PORTAL, 'cy@partner.test', 9),
    invite(INVITE.expired, PORTAL, 'di@partner.test', 1),
    invite(INVITE.taken, PORTAL, 'ed@partner.test', 8, { accepted_by: 'ed', accepted_at: at(9) }),
    invite(INVITE.revoked, PORTAL, 'flo@partner.test', 8, { revoked_by: 'ann', revoked_at: at(9) }),
    invite(INVITE.move, MOVE, 'gus@partner.test', 9, { role: 'stakeholder' }),
  ],
};
const NOW = at(10);

export const projectInviteScenarios: Scenario<DataStore>[] = [
  {
    method: 'projectInvites.create',
    name: 'a new invite, open',
    fixture: { projects: fixture.projects },
    run: async (store) => {
      const made = await store.projectInvites.create({
        id: INVITE.open,
        projectId: PORTAL,
        email: 'cy@partner.test',
        role: 'stakeholder',
        roleIds: ['00000000-0000-4000-8000-0000000000a1'],
        tokenHash: 'hash-new',
        invitedBy: 'ann',
        expiresAt: at(17),
      });
      return { ...made, createdAt: made.createdAt instanceof Date };
    },
  },
  {
    method: 'projectInvites.get',
    name: 'an invite, and an id nothing has',
    fixture,
    run: async (store) => [
      await store.projectInvites.get(INVITE.taken),
      await store.projectInvites.get(id(99)),
    ],
  },
  {
    method: 'projectInvites.findByTokenHash',
    name: 'the invite a token opens, whatever became of it, and a hash nothing has',
    fixture,
    run: async (store) => [
      (await store.projectInvites.findByTokenHash('hash-11'))?.email,
      (await store.projectInvites.findByTokenHash('hash-15'))?.revokedBy,
      await store.projectInvites.findByTokenHash('hash-99'),
    ],
  },
  {
    method: 'projectInvites.listOpenForProject',
    name: 'the project’s open invites, newest first, the expired one among them',
    fixture,
    run: async (store) =>
      (await store.projectInvites.listOpenForProject(PORTAL)).map((row) => [row.email, row.role]),
  },
  {
    method: 'projectInvites.listOpen',
    name: 'every project’s open invites, with the project’s name',
    fixture,
    run: async (store) =>
      (await store.projectInvites.listOpen()).map((row) => [row.email, row.projectName]),
  },
  {
    method: 'projectInvites.accept',
    name: 'an open invite is taken once; an expired, a taken and a revoked one are not',
    fixture,
    run: async (store) => ({
      first: await store.projectInvites.accept(INVITE.open, 'cy', NOW),
      again: await store.projectInvites.accept(INVITE.open, 'dan', NOW),
      expired: await store.projectInvites.accept(INVITE.expired, 'di', NOW),
      revoked: await store.projectInvites.accept(INVITE.revoked, 'flo', NOW),
      row: await store.projectInvites.get(INVITE.open),
    }),
  },
  {
    method: 'projectInvites.revoke',
    name: 'an open invite is ended, an expired one too; a taken one is not',
    fixture,
    run: async (store) => ({
      open: await store.projectInvites.revoke(INVITE.open, 'root', NOW),
      expired: await store.projectInvites.revoke(INVITE.expired, 'root', NOW),
      taken: await store.projectInvites.revoke(INVITE.taken, 'root', NOW),
      left: (await store.projectInvites.listOpenForProject(PORTAL)).map((row) => row.email),
      row: await store.projectInvites.get(INVITE.open),
    }),
  },
  {
    method: 'projectInvites.renew',
    name: 'an expired invite gets a new link and date, and the old link opens nothing',
    fixture,
    run: async (store) => ({
      renewed: await store.projectInvites.renew(INVITE.expired, 'hash-fresh', at(17)),
      revoked: await store.projectInvites.renew(INVITE.revoked, 'hash-other', at(17)),
      old: await store.projectInvites.findByTokenHash('hash-13'),
      fresh: (await store.projectInvites.findByTokenHash('hash-fresh'))?.expiresAt,
      accepts: await store.projectInvites.accept(INVITE.expired, 'di', NOW),
    }),
  },
];
