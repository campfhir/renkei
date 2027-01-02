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
    { subject: 'ann', role_id: USER, given_at: AT },
    { subject: 'ann', role_id: ADMIN, given_by: 'root', given_at: AT },
    { subject: 'bob', role_id: GUEST, given_by: 'ann', given_at: AT },
    { subject: 'cy', role_id: USER, given_by: 'ann', given_at: AT },
  ],
  person_permissions: [
    { subject: 'bob', permission: 'project.risks', given_by: 'ann', given_at: AT },
    { subject: 'bob', permission: 'chat.use', given_by: 'ann', given_at: AT },
    { subject: 'cy', permission: 'chat.use', given_by: 'ann', given_at: AT },
  ],
};

export const roleScenarios: Scenario<DataStore>[] = [
  {
    method: 'roles.list',
    name: 'Administrator first, then by name',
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
    method: 'roles.administrator',
    name: 'the role that holds everything',
    fixture,
    run: async (store) => (await store.roles.administrator())?.id,
  },
  {
    method: 'roles.administrator',
    name: 'none where it was never made',
    run: (store) => store.roles.administrator(),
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
    name: 'takes the role from whoever held it; Administrator stays',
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
    name: 'everyone’s roles, by subject then role',
    fixture,
    run: (store) => store.roles.listPeople(),
  },
  {
    method: 'roles.ofPerson',
    name: 'one person’s roles; none for someone unknown',
    fixture,
    run: async (store) => [await store.roles.ofPerson('ann'), await store.roles.ofPerson('dee')],
  },
  {
    method: 'roles.holders',
    name: 'who holds a role, by subject; nobody for a role that is none',
    fixture,
    run: async (store) => [await store.roles.holders(USER), await store.roles.holders(rid(9))],
  },
  {
    method: 'roles.permissionsOf',
    name: 'what a person’s roles and their own permissions add up to, each once; nothing for someone with neither',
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
    name: 'replaces the roles a person holds, each once; none leaves them with none',
    fixture,
    run: async (store) => {
      await store.roles.give({ subject: 'ann', roleIds: [GUEST, GUEST], by: 'root', at: LATER });
      await store.roles.give({ subject: 'cy', roleIds: [], by: 'root', at: LATER });
      return [await store.roles.ofPerson('ann'), await store.roles.ofPerson('cy')];
    },
  },
  {
    method: 'roles.add',
    name: 'gives roles beside the ones held; one held already is left as it was',
    fixture,
    run: async (store) => {
      await store.roles.add({ subject: 'bob', roleIds: [GUEST, USER], by: null, at: LATER });
      await store.roles.add({ subject: 'dee', roleIds: [], by: null, at: LATER });
      return [await store.roles.ofPerson('bob'), await store.roles.ofPerson('dee')];
    },
  },
  {
    method: 'roles.listPersonPermissions',
    name: 'everyone’s own permissions, by subject then permission',
    fixture,
    run: (store) => store.roles.listPersonPermissions(),
  },
  {
    method: 'roles.personPermissions',
    name: 'one person’s own permissions; none for someone given none',
    fixture,
    run: async (store) => [
      await store.roles.personPermissions('bob'),
      await store.roles.personPermissions('ann'),
    ],
  },
  {
    method: 'roles.setPersonPermissions',
    name: 'replaces a person’s own permissions and leaves their roles; none clears them',
    fixture,
    run: async (store) => {
      await store.roles.setPersonPermissions({
        subject: 'bob',
        permissions: ['project.risks', 'project.files', 'project.files'],
        by: 'root',
        at: LATER,
      });
      await store.roles.setPersonPermissions({
        subject: 'cy',
        permissions: [],
        by: 'root',
        at: LATER,
      });
      return {
        bob: await store.roles.personPermissions('bob'),
        bobMayDo: await store.roles.permissionsOf('bob'),
        cy: await store.roles.personPermissions('cy'),
        cyMayDo: await store.roles.permissionsOf('cy'),
      };
    },
  },
];
