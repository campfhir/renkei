import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, TeamMembers, Teams } from '../../../db.types';
import type { TeamMemberRecord, TeamMemberStatus, TeamRecord, TeamRole, TeamStore } from './types';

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
    condensed: row.condensed,
    condensedVersion: row.condensed_version,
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
    async invite(teamId, subject, invitedBy) {
      const row = await db()
        .insertInto('team_members')
        .values({
          team_id: teamId,
          subject,
          role: 'member',
          status: 'invited',
          invited_by: invitedBy,
        })
        .onConflict((oc) =>
          oc
            .columns(['team_id', 'subject'])
            .doUpdateSet({
              role: 'member',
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
    async saveCondensed(teamId, version, sealed) {
      const result = await db()
        .updateTable('teams')
        .set({ condensed: sealed, condensed_version: version })
        .where('id', '=', teamId)
        .where('context_version', '=', version)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async contextsFor(subject) {
      const rows = await db()
        .selectFrom('team_members')
        .innerJoin('teams', 'teams.id', 'team_members.team_id')
        .select([
          'teams.id',
          'teams.name',
          'teams.context',
          'teams.context_version',
          'teams.condensed',
          'teams.condensed_version',
        ])
        .where('team_members.subject', '=', subject)
        .where('team_members.status', '=', 'active')
        .where('teams.context', 'is not', null)
        .orderBy(sql`LOWER(teams.name)`)
        .orderBy('teams.id')
        .execute();
      return rows.map((row) => ({
        teamId: row.id,
        name: row.name,
        context: row.context ?? '',
        contextVersion: row.context_version,
        condensed: row.condensed,
        condensedVersion: row.condensed_version,
      }));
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
