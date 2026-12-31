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

const BOT = '00000000-0000-4000-8000-0000000000b0';
const SPACE = '00000000-0000-4000-8000-0000000000c0';
const LIBRARY = '00000000-0000-4000-8000-0000000000d0';

const grant = (resource_id: string, grantee_subject: string, team_id: string | null) => ({
  resource_kind: 'space',
  resource_id,
  owner_subject: 'ann',
  grantee_subject,
  role: 'viewer',
  created_at: AT,
  team_id,
});

/** Who holds a grant on the things shared here, and through which team. */
const granted = async (store: DataStore) => {
  const lines: string[] = [];
  for (const subject of ['ann', 'bob', 'cat', 'dan', 'zed']) {
    const bot = await store.agents.findActiveGrant(BOT, subject);
    if (bot) lines.push(`${subject}: bot ${bot.access}/${bot.changes}`);
    for (const kind of ['space', 'prompt_library']) {
      for (const row of await store.resourceGrants.listForGrantee(subject, kind)) {
        lines.push(`${subject}: ${kind} ${row.resourceId.slice(-2)} ${row.role}`);
      }
    }
  }
  return lines;
};

const fixture = {
  identities: [
    { subject: 'ann', email: 'ann@example.test', display_name: 'Ann Lee' },
    { subject: 'bob', email: 'bob@example.test', display_name: null },
  ],
  agents: [{ id: BOT, name: 'Ledger', owner_subject: 'ann' }],
  teams: [
    {
      id: FINANCE,
      name: 'Finance',
      created_by: 'ann',
      context: 'sealed-finance',
      context_version: 2,
      context_updated_by: 'ann',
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
  // Finance is shared a space (as viewers) and a prompt library ann owns;
  // bob holds the space through the team, and dan by name.
  team_shares: [
    {
      team_id: FINANCE,
      resource_kind: 'space',
      resource_id: SPACE,
      owner_subject: 'ann',
      access: 'viewer',
      created_at: AT,
    },
    {
      team_id: FINANCE,
      resource_kind: 'prompt_library',
      resource_id: LIBRARY,
      owner_subject: 'bob',
      access: 'editor',
      created_at: AT,
    },
  ],
  resource_access_grants: [grant(SPACE, 'bob', FINANCE), grant(SPACE, 'dan', null)],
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

const EARLIER = new Date('2026-12-01T08:10:00.000Z');
const EARLY = new Date('2026-12-01T08:40:00.000Z');
const HOUR = new Date('2026-12-01T09:00:00.000Z');
const LATER = new Date('2026-12-01T09:20:00.000Z');
const NEXT_HOUR = new Date('2026-12-01T10:00:00.000Z');

/** Ann and cat are due a rewrite from before the hour; bob's is current. */
const summaries = {
  ...fixture,
  person_team_summaries: [
    { subject: 'ann', summary: 'sealed-ann', built_at: AT, stale_since: EARLY },
    { subject: 'bob', summary: 'sealed-bob', built_at: AT, stale_since: null },
    { subject: 'cat', summary: null, built_at: null, stale_since: EARLIER },
  ],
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
    name: 'someone new and someone who left are asked, as a member or a leader; someone in or asked is not asked twice',
    fixture,
    run: async (store) => [
      await store.teams.invite(FINANCE, 'zed', 'bob'),
      await store.teams.invite(FINANCE, 'dan', 'bob'),
      await store.teams.invite(FINANCE, 'eve', 'bob', 'leader'),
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
    method: 'teams.summariesStaleForTeam',
    name: 'every active member is marked, and nobody only asked or gone',
    fixture: summaries,
    run: async (store) => [
      await store.teams.summariesStaleForTeam(FINANCE, LATER),
      await store.teams.summariesStaleForTeam(NOBODY, LATER),
      await store.teams.staleSummaries(NEXT_HOUR, 10),
      await store.teams.summariesStaleForTeam(FINANCE, LATER, true),
      await store.teams.summaryOf('bob'),
    ],
  },
  {
    method: 'teams.summaryStaleFor',
    name: 'one person is marked, with or without a summary so far',
    fixture: summaries,
    run: async (store) => {
      await store.teams.summaryStaleFor('bob', LATER);
      await store.teams.summaryStaleFor('zed', LATER);
      // Ann left a team: what she carried goes at once.
      await store.teams.summaryStaleFor('ann', LATER, true);
      return [
        await store.teams.summaryOf('bob'),
        await store.teams.summaryOf('zed'),
        await store.teams.summaryOf('ann'),
      ];
    },
  },
  {
    method: 'teams.staleSummaries',
    name: 'those due since before the hour, longest first, up to the limit',
    fixture: summaries,
    run: async (store) => [
      await store.teams.staleSummaries(HOUR, 10),
      await store.teams.staleSummaries(HOUR, 1),
      await store.teams.staleSummaries(EARLIER, 10),
    ],
  },
  {
    method: 'teams.saveSummary',
    name: 'kept and current again, unless it was marked again while it was written',
    fixture: summaries,
    run: async (store) => [
      await store.teams.saveSummary('ann', 'sealed-ann-2', EARLY, LATER),
      // Cat was marked at another moment than the writer read.
      await store.teams.saveSummary('cat', 'sealed-cat', EARLY, LATER),
      await store.teams.saveSummary('zed', 'sealed', EARLY, LATER),
      await store.teams.summaryOf('ann'),
      await store.teams.summaryOf('cat'),
    ],
  },
  {
    method: 'teams.summaryOf',
    name: 'a person’s summary, or null when they never had one',
    fixture: summaries,
    run: async (store) => [
      await store.teams.summaryOf('ann'),
      await store.teams.summaryOf('bob'),
      await store.teams.summaryOf('zed'),
    ],
  },
  {
    method: 'teams.saveSummaryNotes',
    name: 'kept beside the summary, which is then due; cleared; kept for someone with no summary yet',
    fixture: summaries,
    run: async (store) => {
      await store.teams.saveSummaryNotes('bob', 'sealed-notes', LATER);
      await store.teams.saveSummaryNotes('zed', 'sealed-zed-notes', LATER);
      const kept = [await store.teams.summaryOf('bob'), await store.teams.summaryOf('zed')];
      await store.teams.saveSummaryNotes('bob', null, NEXT_HOUR);
      return [...kept, await store.teams.summaryOf('bob')];
    },
  },
  {
    method: 'teams.sharesWith',
    name: 'everything a team is shared',
    fixture,
    run: async (store) => [
      await store.teams.sharesWith(FINANCE),
      await store.teams.sharesWith(DESIGN),
    ],
  },
  {
    method: 'teams.contextsFor',
    name: 'the teams a person is in, each with its context and who is in it; not ones they are only asked into',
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
  {
    method: 'teams.shareWith',
    name: 'every member but the owner is granted; a grant already held is kept; new terms reach the team’s grants',
    fixture,
    run: async (store) => [
      await store.teams.shareWith({
        teamId: FINANCE,
        kind: 'agent',
        resourceId: BOT,
        ownerSubject: 'ann',
        access: 'ask',
        changes: 'deny',
      }),
      // Again as editors: bob's grant came from the team and follows; nobody is newly granted.
      await store.teams.shareWith({
        teamId: FINANCE,
        kind: 'space',
        resourceId: SPACE,
        ownerSubject: 'ann',
        access: 'editor',
        changes: null,
      }),
      await granted(store),
    ],
  },
  {
    method: 'teams.unshare',
    name: 'the share and the grants it made go; a grant given by name stays',
    fixture,
    run: async (store) => [
      await store.teams.unshare(FINANCE, 'space', SPACE),
      await store.teams.unshare(FINANCE, 'space', SPACE),
      await granted(store),
      await store.teams.sharesOf('space', SPACE),
    ],
  },
  {
    method: 'teams.sharesOf',
    name: 'the teams a thing is shared with',
    fixture,
    run: async (store) => [
      await store.teams.sharesOf('space', SPACE),
      await store.teams.sharesOf('agent', BOT),
    ],
  },
  {
    method: 'teams.grantSharesTo',
    name: 'a joiner is granted what the team is shared, but not what they own or already hold',
    fixture,
    run: async (store) => [
      await store.teams.grantSharesTo(FINANCE, 'cat'),
      // Bob owns the library and already holds the space.
      await store.teams.grantSharesTo(FINANCE, 'bob'),
      // Dan holds the space by name: only the library is new.
      await store.teams.grantSharesTo(FINANCE, 'dan'),
      await granted(store),
    ],
  },
  {
    method: 'teams.revokeSharesFrom',
    name: 'a leaver loses what the team gave them, not what they were given by name',
    fixture,
    run: async (store) => [
      await store.teams.revokeSharesFrom(FINANCE, 'bob'),
      await store.teams.revokeSharesFrom(FINANCE, 'dan'),
      await granted(store),
    ],
  },
];
