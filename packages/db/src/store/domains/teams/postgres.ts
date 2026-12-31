import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, TeamMembers, Teams } from '../../../db.types';
import type {
  TeamMemberRecord,
  TeamMemberStatus,
  TeamRecord,
  TeamRole,
  TeamShareKind,
  TeamShareRef,
  TeamStore,
} from './types';

const KINDS: readonly TeamShareKind[] = ['agent', 'chat', 'space', 'prompt_library', 'artifact'];
const kindOf = (value: string): TeamShareKind => KINDS.find((kind) => kind === value) ?? 'chat';
const byKindAndId = (a: TeamShareRef, b: TeamShareRef) =>
  a.kind.localeCompare(b.kind) || a.resourceId.localeCompare(b.resourceId);

const roleOf = (value: string): TeamRole => (value === 'leader' ? 'leader' : 'member');
const statusOf = (value: string): TeamMemberStatus =>
  value === 'invited' || value === 'active' || value === 'declined' ? value : 'left';

function teamOf(row: Selectable<Teams>): TeamRecord {
  return {
    id: row.id,
    name: row.name,
    createdBy: row.created_by,
    context: row.context,
    contextVersion: row.context_version,
    contextUpdatedBy: row.context_updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function memberOf(row: Selectable<TeamMembers>): TeamMemberRecord {
  return {
    teamId: row.team_id,
    subject: row.subject,
    role: roleOf(row.role),
    status: statusOf(row.status),
    invitedBy: row.invited_by,
    invitedAt: row.invited_at,
    respondedAt: row.responded_at,
  };
}

/** Postgres's unique_violation: here, the name. */
const nameTaken = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';

export function postgresTeams(db: () => Kysely<DB>): TeamStore {
  /** Whether the person is the team's only active leader. */
  const onlyLeader = async (handle: Kysely<DB>, teamId: string, subject: string) => {
    const leaders = await handle
      .selectFrom('team_members')
      .select('subject')
      .where('team_id', '=', teamId)
      .where('status', '=', 'active')
      .where('role', '=', 'leader')
      // Held to the end of the transaction: two leaders leaving at once
      // cannot each see the other still there.
      .forUpdate()
      .execute();
    return leaders.length === 1 && leaders[0]?.subject === subject;
  };

  return {
    async create({ id, name, createdBy }) {
      try {
        return await db()
          .transaction()
          .execute(async (trx) => {
            const row = await trx
              .insertInto('teams')
              .values({ id, name, created_by: createdBy })
              .returningAll()
              .executeTakeFirstOrThrow();
            await trx
              .insertInto('team_members')
              .values({
                team_id: id,
                subject: createdBy,
                role: 'leader',
                status: 'active',
                invited_by: createdBy,
                responded_at: sql<Date>`NOW()`,
              })
              .execute();
            return teamOf(row);
          });
      } catch (error) {
        if (nameTaken(error)) return null;
        throw error;
      }
    },
    async get(teamId) {
      const row = await db()
        .selectFrom('teams')
        .selectAll()
        .where('id', '=', teamId)
        .executeTakeFirst();
      return row ? teamOf(row) : null;
    },
    async rename(teamId, name) {
      try {
        const result = await db()
          .updateTable('teams')
          .set({ name, updated_at: sql<Date>`NOW()` })
          .where('id', '=', teamId)
          .executeTakeFirst();
        return Number(result.numUpdatedRows) > 0 ? 'renamed' : 'missing';
      } catch (error) {
        if (nameTaken(error)) return 'taken';
        throw error;
      }
    },
    async delete(teamId) {
      const result = await db().deleteFrom('teams').where('id', '=', teamId).executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listForSubject(subject) {
      const rows = await db()
        .selectFrom('team_members as mine')
        .innerJoin('teams', 'teams.id', 'mine.team_id')
        .select((eb) => [
          'teams.id',
          'teams.name',
          'mine.role',
          'mine.status',
          'mine.invited_by',
          eb
            .selectFrom('team_members as others')
            .select((count) => count.fn.countAll<string>().as('n'))
            .whereRef('others.team_id', '=', 'teams.id')
            .where('others.status', '=', 'active')
            .as('members'),
        ])
        .where('mine.subject', '=', subject)
        .where('mine.status', 'in', ['invited', 'active'])
        .orderBy(sql`LOWER(teams.name)`)
        .orderBy('teams.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: roleOf(row.role),
        status: row.status === 'invited' ? 'invited' : 'active',
        invitedBy: row.invited_by,
        members: Number(row.members ?? 0),
      }));
    },
    async listAll() {
      const rows = await db()
        .selectFrom('teams')
        .select((eb) => [
          'teams.id',
          'teams.name',
          eb
            .selectFrom('team_members')
            .select((count) => count.fn.countAll<string>().as('n'))
            .whereRef('team_members.team_id', '=', 'teams.id')
            .where('team_members.status', '=', 'active')
            .as('members'),
        ])
        .orderBy(sql`LOWER(teams.name)`)
        .orderBy('teams.id')
        .execute();
      return rows.map((row) => ({ id: row.id, name: row.name, members: Number(row.members ?? 0) }));
    },
    async members(teamId) {
      const rows = await db()
        .selectFrom('team_members')
        .selectAll()
        .where('team_id', '=', teamId)
        .where('status', 'in', ['invited', 'active'])
        .orderBy(sql`CASE WHEN role = 'leader' THEN 0 ELSE 1 END`)
        .orderBy('subject')
        .execute();
      return rows.map(memberOf);
    },
    async membership(teamId, subject) {
      const row = await db()
        .selectFrom('team_members')
        .selectAll()
        .where('team_id', '=', teamId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? memberOf(row) : null;
    },
    async invite(teamId, subject, invitedBy, role = 'member') {
      const row = await db()
        .insertInto('team_members')
        .values({
          team_id: teamId,
          subject,
          role,
          status: 'invited',
          invited_by: invitedBy,
        })
        .onConflict((oc) =>
          oc
            .columns(['team_id', 'subject'])
            .doUpdateSet({
              role,
              status: 'invited',
              invited_by: invitedBy,
              invited_at: sql<Date>`NOW()`,
              responded_at: null,
            })
            .where('team_members.status', 'in', ['declined', 'left'])
        )
        .returning('subject')
        .executeTakeFirst();
      return row ? 'invited' : 'already';
    },
    async respond(teamId, subject, accept) {
      const result = await db()
        .updateTable('team_members')
        .set({ status: accept ? 'active' : 'declined', responded_at: sql<Date>`NOW()` })
        .where('team_id', '=', teamId)
        .where('subject', '=', subject)
        .where('status', '=', 'invited')
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async removeMember(teamId, subject) {
      return db()
        .transaction()
        .execute(async (trx) => {
          if (await onlyLeader(trx, teamId, subject)) return 'last_leader';
          const result = await trx
            .updateTable('team_members')
            .set({ status: 'left', role: 'member', responded_at: sql<Date>`NOW()` })
            .where('team_id', '=', teamId)
            .where('subject', '=', subject)
            .where('status', 'in', ['invited', 'active'])
            .executeTakeFirst();
          return Number(result.numUpdatedRows) > 0 ? 'removed' : 'missing';
        });
    },
    async setRole(teamId, subject, role) {
      return db()
        .transaction()
        .execute(async (trx) => {
          if (role === 'member' && (await onlyLeader(trx, teamId, subject))) return 'last_leader';
          const result = await trx
            .updateTable('team_members')
            .set({ role })
            .where('team_id', '=', teamId)
            .where('subject', '=', subject)
            .where('status', '=', 'active')
            .executeTakeFirst();
          return Number(result.numUpdatedRows) > 0 ? 'changed' : 'missing';
        });
    },
    async saveContext(teamId, sealed, by) {
      const row = await db()
        .updateTable('teams')
        .set({
          context: sealed,
          context_version: sql<number>`context_version + 1`,
          context_updated_by: by,
          updated_at: sql<Date>`NOW()`,
        })
        .where('id', '=', teamId)
        .returning('context_version')
        .executeTakeFirst();
      return row?.context_version ?? null;
    },
    async summariesStaleForTeam(teamId, now, drop = false) {
      const result = await db()
        .insertInto('person_team_summaries')
        .columns(['subject', 'stale_since'])
        .expression(
          db()
            .selectFrom('team_members')
            .select(['team_members.subject', sql<Date>`${now}::timestamptz`.as('stale_since')])
            .where('team_members.team_id', '=', teamId)
            .where('team_members.status', '=', 'active')
        )
        .onConflict((oc) =>
          oc.column('subject').doUpdateSet({ stale_since: now, ...(drop ? { summary: null } : {}) })
        )
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0);
    },
    async summaryStaleFor(subject, now, drop = false) {
      await db()
        .insertInto('person_team_summaries')
        .values({ subject, stale_since: now })
        .onConflict((oc) =>
          oc.column('subject').doUpdateSet({ stale_since: now, ...(drop ? { summary: null } : {}) })
        )
        .execute();
    },
    async staleSummaries(before, limit) {
      const rows = await db()
        .selectFrom('person_team_summaries')
        .select(['subject', 'stale_since'])
        .where('stale_since', '<', before)
        .orderBy('stale_since')
        .orderBy('subject')
        .limit(limit)
        .execute();
      return rows.flatMap((row) =>
        row.stale_since ? [{ subject: row.subject, staleSince: row.stale_since }] : []
      );
    },
    async saveSummary(subject, sealed, staleSince, now) {
      const row = await db()
        .updateTable('person_team_summaries')
        .set({
          summary: sealed,
          built_at: now,
          stale_since: sql<Date | null>`CASE WHEN stale_since = ${staleSince}::timestamptz THEN NULL ELSE stale_since END`,
        })
        .where('subject', '=', subject)
        .returning('stale_since')
        .executeTakeFirst();
      return row !== undefined && row.stale_since === null;
    },
    async summaryOf(subject) {
      const row = await db()
        .selectFrom('person_team_summaries')
        .select(['summary', 'built_at', 'stale_since', 'notes'])
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row
        ? {
            summary: row.summary,
            builtAt: row.built_at,
            staleSince: row.stale_since,
            notes: row.notes,
          }
        : null;
    },
    async saveSummaryNotes(subject, sealed, now) {
      await db()
        .insertInto('person_team_summaries')
        .values({ subject, notes: sealed, stale_since: now })
        .onConflict((oc) => oc.column('subject').doUpdateSet({ notes: sealed, stale_since: now }))
        .execute();
    },
    async sharesWith(teamId) {
      const rows = await db()
        .selectFrom('team_shares')
        .selectAll()
        .where('team_id', '=', teamId)
        .orderBy('resource_kind')
        .orderBy('resource_id')
        .execute();
      return rows.map((row) => ({
        teamId: row.team_id,
        kind: kindOf(row.resource_kind),
        resourceId: row.resource_id,
        ownerSubject: row.owner_subject,
        access: row.access,
        changes: row.changes,
      }));
    },
    async contextsFor(subject) {
      const rows = await db()
        .selectFrom('team_members')
        .innerJoin('teams', 'teams.id', 'team_members.team_id')
        .select(['teams.id', 'teams.name', 'teams.context', 'teams.context_version'])
        .where('team_members.subject', '=', subject)
        .where('team_members.status', '=', 'active')
        .orderBy(sql`LOWER(teams.name)`)
        .orderBy('teams.id')
        .execute();
      if (rows.length === 0) return [];
      const people = await db()
        .selectFrom('team_members')
        .leftJoin('identities', 'identities.subject', 'team_members.subject')
        .select([
          'team_members.team_id',
          'team_members.subject',
          'team_members.role',
          sql<string>`COALESCE(NULLIF(identities.display_name, ''), identities.email, team_members.subject)`.as(
            'name'
          ),
        ])
        .where(
          'team_members.team_id',
          'in',
          rows.map((row) => row.id)
        )
        .where('team_members.status', '=', 'active')
        .orderBy(sql`team_members.role = 'leader' DESC`)
        .orderBy('name')
        .orderBy('team_members.subject')
        .execute();
      return rows.map((row) => ({
        teamId: row.id,
        name: row.name,
        context: row.context,
        contextVersion: row.context_version,
        members: people
          .filter((person) => person.team_id === row.id)
          .map((person) => ({
            subject: person.subject,
            name: person.name,
            role: roleOf(person.role),
          })),
      }));
    },
    async shareWith(share) {
      return db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .insertInto('team_shares')
            .values({
              team_id: share.teamId,
              resource_kind: share.kind,
              resource_id: share.resourceId,
              owner_subject: share.ownerSubject,
              access: share.access,
              changes: share.changes,
            })
            .onConflict((oc) =>
              oc
                .columns(['team_id', 'resource_kind', 'resource_id'])
                .doUpdateSet({ access: share.access, changes: share.changes })
            )
            .execute();
          // The grants this team already made follow the new terms.
          if (share.kind === 'agent') {
            await trx
              .updateTable('agent_access_grants')
              .set({ access: share.access, changes: share.changes ?? 'ask' })
              .where('agent_id', '=', share.resourceId)
              .where('team_id', '=', share.teamId)
              .execute();
          } else {
            await trx
              .updateTable('resource_access_grants')
              .set({ role: share.access })
              .where('resource_kind', '=', share.kind)
              .where('resource_id', '=', share.resourceId)
              .where('team_id', '=', share.teamId)
              .execute();
          }
          const members = trx
            .selectFrom('team_members')
            .where('team_members.team_id', '=', share.teamId)
            .where('team_members.status', '=', 'active')
            .where('team_members.subject', '<>', share.ownerSubject);
          const made =
            share.kind === 'agent'
              ? await trx
                  .insertInto('agent_access_grants')
                  .columns([
                    'agent_id',
                    'owner_subject',
                    'grantee_subject',
                    'access',
                    'changes',
                    'team_id',
                  ])
                  .expression(
                    members.select([
                      sql<string>`${share.resourceId}::uuid`.as('agent_id'),
                      sql<string>`${share.ownerSubject}`.as('owner_subject'),
                      'team_members.subject',
                      sql<string>`${share.access}`.as('access'),
                      sql<string>`${share.changes ?? 'ask'}`.as('changes'),
                      'team_members.team_id',
                    ])
                  )
                  .onConflict((oc) => oc.columns(['agent_id', 'grantee_subject']).doNothing())
                  .returning('grantee_subject')
                  .execute()
              : await trx
                  .insertInto('resource_access_grants')
                  .columns([
                    'resource_kind',
                    'resource_id',
                    'owner_subject',
                    'grantee_subject',
                    'role',
                    'team_id',
                  ])
                  .expression(
                    members.select([
                      sql<string>`${share.kind}`.as('resource_kind'),
                      sql<string>`${share.resourceId}::uuid`.as('resource_id'),
                      sql<string>`${share.ownerSubject}`.as('owner_subject'),
                      'team_members.subject',
                      sql<string>`${share.access}`.as('role'),
                      'team_members.team_id',
                    ])
                  )
                  .onConflict((oc) =>
                    oc.columns(['resource_kind', 'resource_id', 'grantee_subject']).doNothing()
                  )
                  .returning('grantee_subject')
                  .execute();
          return made.map((row) => row.grantee_subject).sort();
        });
    },
    async unshare(teamId, kind, resourceId) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const gone = await trx
            .deleteFrom('team_shares')
            .where('team_id', '=', teamId)
            .where('resource_kind', '=', kind)
            .where('resource_id', '=', resourceId)
            .executeTakeFirst();
          const lost =
            kind === 'agent'
              ? await trx
                  .deleteFrom('agent_access_grants')
                  .where('agent_id', '=', resourceId)
                  .where('team_id', '=', teamId)
                  .returning('grantee_subject')
                  .execute()
              : await trx
                  .deleteFrom('resource_access_grants')
                  .where('resource_kind', '=', kind)
                  .where('resource_id', '=', resourceId)
                  .where('team_id', '=', teamId)
                  .returning('grantee_subject')
                  .execute();
          if (Number(gone.numDeletedRows) === 0) return null;
          return lost.map((row) => row.grantee_subject).sort();
        });
    },
    async sharesOf(kind, resourceId) {
      const rows = await db()
        .selectFrom('team_shares')
        .innerJoin('teams', 'teams.id', 'team_shares.team_id')
        .select((eb) => [
          'teams.id',
          'teams.name',
          'team_shares.access',
          'team_shares.changes',
          eb
            .selectFrom('team_members')
            .select((count) => count.fn.countAll<string>().as('n'))
            .whereRef('team_members.team_id', '=', 'teams.id')
            .where('team_members.status', '=', 'active')
            .as('members'),
        ])
        .where('team_shares.resource_kind', '=', kind)
        .where('team_shares.resource_id', '=', resourceId)
        .orderBy(sql`LOWER(teams.name)`)
        .orderBy('teams.id')
        .execute();
      return rows.map((row) => ({
        teamId: row.id,
        teamName: row.name,
        members: Number(row.members ?? 0),
        access: row.access,
        changes: row.changes,
      }));
    },
    async grantSharesTo(teamId, subject) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const shares = trx
            .selectFrom('team_shares')
            .where('team_shares.team_id', '=', teamId)
            .where('team_shares.owner_subject', '<>', subject);
          const bots = await trx
            .insertInto('agent_access_grants')
            .columns([
              'agent_id',
              'owner_subject',
              'grantee_subject',
              'access',
              'changes',
              'team_id',
            ])
            .expression(
              shares
                .where('team_shares.resource_kind', '=', 'agent')
                .select([
                  'team_shares.resource_id',
                  'team_shares.owner_subject',
                  sql<string>`${subject}`.as('grantee_subject'),
                  'team_shares.access',
                  sql<string>`COALESCE(team_shares.changes, 'ask')`.as('changes'),
                  'team_shares.team_id',
                ])
            )
            .onConflict((oc) => oc.columns(['agent_id', 'grantee_subject']).doNothing())
            .returning(['agent_id', 'owner_subject'])
            .execute();
          const others = await trx
            .insertInto('resource_access_grants')
            .columns([
              'resource_kind',
              'resource_id',
              'owner_subject',
              'grantee_subject',
              'role',
              'team_id',
            ])
            .expression(
              shares
                .where('team_shares.resource_kind', '<>', 'agent')
                .select([
                  'team_shares.resource_kind',
                  'team_shares.resource_id',
                  'team_shares.owner_subject',
                  sql<string>`${subject}`.as('grantee_subject'),
                  'team_shares.access',
                  'team_shares.team_id',
                ])
            )
            .onConflict((oc) =>
              oc.columns(['resource_kind', 'resource_id', 'grantee_subject']).doNothing()
            )
            .returning(['resource_kind', 'resource_id', 'owner_subject'])
            .execute();
          return [
            ...bots.map((row) => ({
              kind: kindOf('agent'),
              resourceId: row.agent_id,
              ownerSubject: row.owner_subject,
            })),
            ...others.map((row) => ({
              kind: kindOf(row.resource_kind),
              resourceId: row.resource_id,
              ownerSubject: row.owner_subject,
            })),
          ].sort(byKindAndId);
        });
    },
    async revokeSharesFrom(teamId, subject) {
      const bots = await db()
        .deleteFrom('agent_access_grants')
        .where('team_id', '=', teamId)
        .where('grantee_subject', '=', subject)
        .returning(['agent_id', 'owner_subject'])
        .execute();
      const others = await db()
        .deleteFrom('resource_access_grants')
        .where('team_id', '=', teamId)
        .where('grantee_subject', '=', subject)
        .returning(['resource_kind', 'resource_id', 'owner_subject'])
        .execute();
      return [
        ...bots.map((row) => ({
          kind: kindOf('agent'),
          resourceId: row.agent_id,
          ownerSubject: row.owner_subject,
        })),
        ...others.map((row) => ({
          kind: kindOf(row.resource_kind),
          resourceId: row.resource_id,
          ownerSubject: row.owner_subject,
        })),
      ].sort(byKindAndId);
    },
    async activeSubjects(teamId) {
      const rows = await db()
        .selectFrom('team_members')
        .select('subject')
        .where('team_id', '=', teamId)
        .where('status', '=', 'active')
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
  };
}
