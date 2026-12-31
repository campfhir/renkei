import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const AT = new Date('2026-12-01T09:00:00.000Z');
const FINANCE = '00000000-0000-4000-8000-00000000f1a0';
const DESIGN = '00000000-0000-4000-8000-00000000de51';
const NEW = '00000000-0000-4000-8000-0000000000aa';
const NOBODY = '00000000-0000-4000-8000-000000000000';

const member = (team_id: string, subject: string, role: string, status: string) => ({
  team_id,
  subject,
  role,
  status,
  invited_by: 'ann',
  invited_at: AT,
  responded_at: status === 'invited' ? null : AT,
});

const fixture = {
  teams: [
    {
      id: FINANCE,
      name: 'Finance',
      created_by: 'ann',
      context: 'sealed-finance',
      context_version: 2,
      context_updated_by: 'ann',
      condensed: 'sealed-finance-short',
      condensed_version: 1,
      created_at: AT,
      updated_at: AT,
    },
    { id: DESIGN, name: 'design', created_by: 'ann', created_at: AT, updated_at: AT },
  ],
  team_members: [
    member(FINANCE, 'ann', 'leader', 'active'),
    member(FINANCE, 'bob', 'member', 'active'),
    member(FINANCE, 'cat', 'member', 'invited'),
    member(FINANCE, 'dan', 'member', 'left'),
    member(FINANCE, 'eve', 'member', 'declined'),
    member(DESIGN, 'ann', 'leader', 'active'),
    member(DESIGN, 'bob', 'leader', 'active'),
    member(DESIGN, 'dan', 'member', 'invited'),
  ],
};

/** Who stands where in a team, without the times the database sets. */
const standing = async (store: DataStore, teamId: string, subjects: string[]) =>
  Promise.all(
    subjects.map(async (subject) => {
      const row = await store.teams.membership(teamId, subject);
      return row ? `${subject}: ${row.role}, ${row.status}, by ${row.invitedBy}` : `${subject}: —`;
    })
  );

/** A team without the times the database sets. */
const settled = async (store: DataStore, teamId: string) => {
  const row = await store.teams.get(teamId);
  if (!row) return null;
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = row;
  return rest;
};

export const teamScenarios: Scenario<DataStore>[] = [
  {
    method: 'teams.create',
    name: 'its maker leads it; a name is one team’s, however capitalized',
    fixture,
    run: async (store) => [
      (await store.teams.create({ id: NEW, name: 'Payroll', createdBy: 'bob' }))?.name,
      await store.teams.create({ id: NOBODY, name: 'FINANCE', createdBy: 'bob' }),
      await settled(store, NEW),
      await standing(store, NEW, ['bob']),
    ],
  },
  {
    method: 'teams.get',
    name: 'a team with a context, one without, none',
    fixture,
    run: async (store) => [
      await store.teams.get(FINANCE),
      await store.teams.get(DESIGN),
      await store.teams.get(NOBODY),
    ],
  },
  {
    method: 'teams.rename',
    name: 'renamed, refused another team’s name, no such team',
    fixture,
    run: async (store) => [
      await store.teams.rename(DESIGN, 'Product design'),
      await store.teams.rename(DESIGN, 'finance'),
      await store.teams.rename(NOBODY, 'Anything'),
      (await store.teams.get(DESIGN))?.name,
    ],
  },
  {
    method: 'teams.delete',
    name: 'the team and its members go',
    fixture,
    run: async (store) => [
      await store.teams.delete(FINANCE),
      await store.teams.delete(FINANCE),
      await store.teams.get(FINANCE),
      await store.teams.listForSubject('bob'),
    ],
  },
  {
    method: 'teams.listForSubject',
    name: 'in and asked into, by name; not one declined or left',
    fixture,
    run: async (store) => [
      await store.teams.listForSubject('ann'),
      await store.teams.listForSubject('cat'),
      await store.teams.listForSubject('dan'),
      await store.teams.listForSubject('eve'),
    ],
  },
  {
    method: 'teams.listAll',
    name: 'every team by name, counting who is in',
    fixture,
    run: (store) => store.teams.listAll(),
  },
  {
    method: 'teams.members',
    name: 'leaders first, then those in and asked; not those gone',
    fixture,
    run: async (store) => [await store.teams.members(FINANCE), await store.teams.members(NOBODY)],
  },
  {
    method: 'teams.membership',
    name: 'one person’s row, whatever its status',
    fixture,
    run: async (store) => [
      await store.teams.membership(FINANCE, 'dan'),
      await store.teams.membership(FINANCE, 'zed'),
    ],
  },
  {
    method: 'teams.invite',
    name: 'someone new and someone who left are asked; someone in or asked is not asked twice',
    fixture,
    run: async (store) => [
      await store.teams.invite(FINANCE, 'zed', 'bob'),
      await store.teams.invite(FINANCE, 'dan', 'bob'),
      await store.teams.invite(FINANCE, 'eve', 'bob'),
      await store.teams.invite(FINANCE, 'bob', 'bob'),
      await store.teams.invite(FINANCE, 'cat', 'bob'),
      await standing(store, FINANCE, ['zed', 'dan', 'eve', 'bob', 'cat']),
    ],
  },
  {
    method: 'teams.respond',
    name: 'asked: in or declined; not asked: nothing',
    fixture,
    run: async (store) => [
      await store.teams.respond(FINANCE, 'cat', true),
      await store.teams.respond(DESIGN, 'dan', false),
      await store.teams.respond(FINANCE, 'cat', false),
      await store.teams.respond(FINANCE, 'zed', true),
      await standing(store, FINANCE, ['cat']),
      await standing(store, DESIGN, ['dan']),
    ],
  },
  {
    method: 'teams.removeMember',
    name: 'a member leaves, an invitation is taken back; the only leader stays',
    fixture,
    run: async (store) => [
      await store.teams.removeMember(FINANCE, 'bob'),
      await store.teams.removeMember(FINANCE, 'cat'),
      await store.teams.removeMember(FINANCE, 'ann'),
      await store.teams.removeMember(FINANCE, 'dan'),
      // Design has two leaders: one may go, the other then may not.
      await store.teams.removeMember(DESIGN, 'ann'),
      await store.teams.removeMember(DESIGN, 'bob'),
      await standing(store, FINANCE, ['ann', 'bob', 'cat']),
      await standing(store, DESIGN, ['ann', 'bob']),
    ],
  },
  {
    method: 'teams.setRole',
    name: 'a member leads; the only leader is not made a member; someone only asked is not led',
    fixture,
    run: async (store) => [
      await store.teams.setRole(FINANCE, 'ann', 'member'),
      await store.teams.setRole(FINANCE, 'bob', 'leader'),
      await store.teams.setRole(FINANCE, 'ann', 'member'),
      await store.teams.setRole(FINANCE, 'cat', 'leader'),
      await standing(store, FINANCE, ['ann', 'bob', 'cat']),
    ],
  },
  {
    method: 'teams.saveContext',
    name: 'each change is a new version; cleared is still a change',
    fixture,
    run: async (store) => [
      await store.teams.saveContext(FINANCE, 'sealed-finance-3', 'bob'),
      await store.teams.saveContext(DESIGN, 'sealed-design', 'ann'),
      await store.teams.saveContext(DESIGN, null, 'ann'),
      await store.teams.saveContext(NOBODY, 'sealed', 'ann'),
      await settled(store, FINANCE),
      await settled(store, DESIGN),
    ],
  },
  {
    method: 'teams.saveCondensed',
    name: 'kept for the version it was written from, refused for an older one',
    fixture,
    run: async (store) => [
      await store.teams.saveCondensed(FINANCE, 1, 'sealed-stale'),
      await store.teams.saveCondensed(FINANCE, 2, 'sealed-finance-short-2'),
      await settled(store, FINANCE),
    ],
  },
  {
    method: 'teams.contextsFor',
    name: 'the written contexts of the teams a person is in, not ones they are only asked into',
    fixture,
    run: async (store) => [
      await store.teams.contextsFor('bob'),
      await store.teams.contextsFor('cat'),
      await store.teams.contextsFor('zed'),
    ],
  },
  {
    method: 'teams.activeSubjects',
    name: 'who is in, in order',
    fixture,
    run: async (store) => [
      await store.teams.activeSubjects(FINANCE),
      await store.teams.activeSubjects(NOBODY),
    ],
  },
];
