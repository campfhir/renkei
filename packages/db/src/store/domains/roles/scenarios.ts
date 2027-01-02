import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const rid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ADMIN = rid(1);
const USER = rid(2);
const GUEST = rid(3);
const AT = new Date('2029-12-01T00:00:00.000Z');
const LATER = new Date('2029-12-02T00:00:00.000Z');

const fixture = {
  roles: [
    { id: GUEST, name: 'Project guest', permissions: ['projects.use'], updated_at: AT },
    {
      id: USER,
      name: 'User',
      permissions: ['chat.use', 'projects.use'],
      builtin: 'user',
      updated_at: AT,
    },
    {
      id: ADMIN,
      name: 'Administrator',
      permissions: ['*'],
      builtin: 'administrator',
      updated_at: AT,
    },
  ],
  person_roles: [
    { subject: 'ann', role_id: USER, from_idp: true, given_at: AT },
    { subject: 'ann', role_id: ADMIN, from_idp: false, given_by: 'root', given_at: AT },
    { subject: 'bob', role_id: GUEST, from_idp: false, given_by: 'ann', given_at: AT },
    { subject: 'cy', role_id: USER, from_idp: true, given_at: AT },
    { subject: 'cy', role_id: USER, from_idp: false, given_by: 'ann', given_at: AT },
  ],
};

export const roleScenarios: Scenario<DataStore>[] = [
  {
    method: 'roles.list',
    name: 'the built-in roles first, then by name',
    fixture,
    run: (store) => store.roles.list(),
  },
  {
    method: 'roles.get',
    name: 'a role, and an id nothing has',
    fixture,
    run: async (store) => [await store.roles.get(GUEST), await store.roles.get(rid(9))],
  },
  {
    method: 'roles.builtin',
    name: 'a built-in role by what it is, and a name that is none',
    fixture,
    run: async (store) => [
      (await store.roles.builtin('administrator'))?.id,
      await store.roles.builtin('owner'),
    ],
  },
  {
    method: 'roles.create',
    name: 'makes a role; refuses a name another has',
    fixture,
    run: async (store) => {
      const role = { permissions: ['library.use'], by: 'ann', at: LATER };
      return {
        made: await store.roles.create({ id: rid(4), name: 'Reader', ...role }),
        taken: await store.roles.create({ id: rid(5), name: 'User', ...role }),
        reader: await store.roles.get(rid(4)),
        all: (await store.roles.list()).map((found) => found.name),
      };
    },
  },
  {
    method: 'roles.update',
    name: 'renames and replaces the permissions; refuses a taken name and an unknown role',
    fixture,
    run: async (store) => {
      const change = { permissions: ['projects.use', 'library.use'], by: 'ann', at: LATER };
      return {
        changed: await store.roles.update({ id: GUEST, name: 'Guest', ...change }),
        taken: await store.roles.update({ id: GUEST, name: 'User', ...change }),
        unknown: await store.roles.update({ id: rid(9), name: 'Nobody', ...change }),
        guest: await store.roles.get(GUEST),
      };
    },
  },
  {
    method: 'roles.remove',
    name: 'takes the role from whoever held it; a built-in role stays',
    fixture,
    run: async (store) => ({
      removed: await store.roles.remove(GUEST),
      builtin: await store.roles.remove(ADMIN),
      unknown: await store.roles.remove(rid(9)),
      left: (await store.roles.list()).map((role) => role.name),
      bob: await store.roles.ofPerson('bob'),
    }),
  },
  {
    method: 'roles.setTokenLimits',
    name: 'a role’s limits for the week and the month, either left unset; no such role is false',
    fixture,
    run: async (store) => ({
      set: await store.roles.setTokenLimits({
        id: USER,
        limits: { weekly: 5_000_000, monthly: null },
        by: 'ann',
        at: LATER,
      }),
      unknown: await store.roles.setTokenLimits({
        id: rid(9),
        limits: { weekly: 1, monthly: 1 },
        by: 'ann',
        at: LATER,
      }),
      user: await store.roles.get(USER),
      guest: await store.roles.get(GUEST),
    }),
  },
  {
    method: 'roles.tokenLimitsOf',
    name: 'the highest limit any of a person’s roles sets, per period; none where no role sets one',
    fixture,
    run: async (store) => {
      const set = (id: string, weekly: number | null, monthly: number | null) =>
        store.roles.setTokenLimits({ id, limits: { weekly, monthly }, by: 'ann', at: LATER });
      await set(USER, 2_000_000, null);
      await set(ADMIN, 9_000_000, 40_000_000);
      await set(GUEST, null, 500_000);
      return {
        ann: await store.roles.tokenLimitsOf('ann'),
        bob: await store.roles.tokenLimitsOf('bob'),
        cy: await store.roles.tokenLimitsOf('cy'),
        nobody: await store.roles.tokenLimitsOf('zed'),
      };
    },
  },
  {
    method: 'roles.listPeople',
    name: 'everyone’s roles, by subject then role, a given one before the identity provider’s',
    fixture,
    run: (store) => store.roles.listPeople(),
  },
  {
    method: 'roles.ofPerson',
    name: 'one person’s roles from both sources; none for someone unknown',
    fixture,
    run: async (store) => [await store.roles.ofPerson('cy'), await store.roles.ofPerson('dee')],
  },
  {
    method: 'roles.holders',
    name: 'each holder once, whichever source gave it',
    fixture,
    run: async (store) => [await store.roles.holders(USER), await store.roles.holders(rid(9))],
  },
  {
    method: 'roles.permissionsOf',
    name: 'what a person’s roles add up to, each permission once; nothing for someone with no role',
    fixture,
    run: async (store) => ({
      ann: await store.roles.permissionsOf('ann'),
      bob: await store.roles.permissionsOf('bob'),
      cy: await store.roles.permissionsOf('cy'),
      dee: await store.roles.permissionsOf('dee'),
    }),
  },
  {
    method: 'roles.give',
    name: 'replaces what an administrator gave and leaves what the identity provider gave',
    fixture,
    run: async (store) => {
      await store.roles.give({ subject: 'ann', roleIds: [GUEST, GUEST], by: 'root', at: LATER });
      await store.roles.give({ subject: 'cy', roleIds: [], by: 'root', at: LATER });
      return [await store.roles.ofPerson('ann'), await store.roles.ofPerson('cy')];
    },
  },
  {
    method: 'roles.setFromIdp',
    name: 'replaces what the identity provider gave and leaves what an administrator gave',
    fixture,
    run: async (store) => {
      await store.roles.setFromIdp('ann', [], LATER);
      await store.roles.setFromIdp('bob', [USER], LATER);
      return [await store.roles.ofPerson('ann'), await store.roles.ofPerson('bob')];
    },
  },
];
