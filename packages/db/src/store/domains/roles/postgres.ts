import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, Roles } from '../../../db.types';
import type { RoleRecord, RoleStore } from './types';

/** A bigint column, which the driver hands over as text. */
const tokens = (value: string | null): number | null => (value === null ? null : Number(value));

function roleOf(row: Selectable<Roles>): RoleRecord {
  return {
    id: row.id,
    name: row.name,
    permissions: row.permissions,
    builtin: row.builtin,
    tokenLimitWeekly: tokens(row.token_limit_weekly),
    tokenLimitMonthly: tokens(row.token_limit_monthly),
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

/** A name another role already has: the one constraint a person can trip. */
const nameTaken = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';

export function postgresRoles(db: () => Kysely<DB>): RoleStore {
  /** Replace one source's rows for a person, leaving the other source's. */
  const replace = (
    subject: string,
    fromIdp: boolean,
    roleIds: string[],
    by: string | null,
    at: Date
  ) =>
    db()
      .transaction()
      .execute(async (trx) => {
        await trx
          .deleteFrom('person_roles')
          .where('subject', '=', subject)
          .where('from_idp', '=', fromIdp)
          .execute();
        if (roleIds.length === 0) return;
        await trx
          .insertInto('person_roles')
          .values(
            [...new Set(roleIds)].map((roleId) => ({
              subject,
              role_id: roleId,
              from_idp: fromIdp,
              given_by: by,
              given_at: at,
            }))
          )
          .execute();
      });

  return {
    async list() {
      const rows = await db()
        .selectFrom('roles')
        .selectAll()
        .orderBy(sql`builtin IS NULL`)
        .orderBy('builtin')
        .orderBy('name')
        .execute();
      return rows.map(roleOf);
    },
    async get(id) {
      const row = await db()
        .selectFrom('roles')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? roleOf(row) : null;
    },
    async builtin(name) {
      const row = await db()
        .selectFrom('roles')
        .selectAll()
        .where('builtin', '=', name)
        .executeTakeFirst();
      return row ? roleOf(row) : null;
    },
    async create({ id, name, permissions, by, at }) {
      try {
        await db()
          .insertInto('roles')
          .values({ id, name, permissions, updated_by: by, updated_at: at })
          .execute();
        return true;
      } catch (error) {
        if (nameTaken(error)) return false;
        throw error;
      }
    },
    async update({ id, name, permissions, by, at }) {
      try {
        const result = await db()
          .updateTable('roles')
          .set({ name, permissions, updated_by: by, updated_at: at })
          .where('id', '=', id)
          .executeTakeFirst();
        return Number(result.numUpdatedRows) > 0;
      } catch (error) {
        if (nameTaken(error)) return false;
        throw error;
      }
    },
    async remove(id) {
      const result = await db()
        .deleteFrom('roles')
        .where('id', '=', id)
        .where('builtin', 'is', null)
        .executeTakeFirst();
      if (Number(result.numDeletedRows) === 0) return false;
      // A bot opened to the role is open to one role fewer.
      await db()
        .updateTable('agents')
        .set({ role_ids: sql<string[]>`array_remove(role_ids, ${id})` })
        .where(sql<boolean>`${id} = ANY(role_ids)`)
        .execute();
      // So is an organization account.
      await db()
        .updateTable('organization_accounts')
        .set({ role_ids: sql<string[]>`array_remove(role_ids, ${id})` })
        .where(sql<boolean>`${id} = ANY(role_ids)`)
        .execute();
      return true;
    },

    async setTokenLimits({ id, limits, by, at }) {
      const result = await db()
        .updateTable('roles')
        .set({
          token_limit_weekly: limits.weekly,
          token_limit_monthly: limits.monthly,
          updated_by: by,
          updated_at: at,
        })
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async tokenLimitsOf(subject) {
      const row = await db()
        .selectFrom('person_roles')
        .innerJoin('roles', 'roles.id', 'person_roles.role_id')
        .select((eb) => [
          eb.fn.max('roles.token_limit_weekly').as('weekly'),
          eb.fn.max('roles.token_limit_monthly').as('monthly'),
        ])
        .where('person_roles.subject', '=', subject)
        .executeTakeFirst();
      return { weekly: tokens(row?.weekly ?? null), monthly: tokens(row?.monthly ?? null) };
    },

    async listPeople() {
      const rows = await db()
        .selectFrom('person_roles')
        .select(['subject', 'role_id', 'from_idp'])
        .orderBy('subject')
        .orderBy('role_id')
        .orderBy('from_idp')
        .execute();
      return rows.map((row) => ({
        subject: row.subject,
        roleId: row.role_id,
        fromIdp: row.from_idp,
      }));
    },
    async ofPerson(subject) {
      const rows = await db()
        .selectFrom('person_roles')
        .select(['subject', 'role_id', 'from_idp'])
        .where('subject', '=', subject)
        .orderBy('role_id')
        .orderBy('from_idp')
        .execute();
      return rows.map((row) => ({
        subject: row.subject,
        roleId: row.role_id,
        fromIdp: row.from_idp,
      }));
    },
    async holders(roleId) {
      const rows = await db()
        .selectFrom('person_roles')
        .select('subject')
        .distinct()
        .where('role_id', '=', roleId)
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async permissionsOf(subject) {
      const rows = await db()
        .selectFrom('person_roles')
        .innerJoin('roles', 'roles.id', 'person_roles.role_id')
        .select(sql<string>`unnest(roles.permissions)`.as('permission'))
        .distinct()
        .where('person_roles.subject', '=', subject)
        .orderBy('permission')
        .execute();
      return rows.map((row) => row.permission);
    },
    async give({ subject, roleIds, by, at }) {
      await replace(subject, false, roleIds, by, at);
    },
    async setFromIdp(subject, roleIds, at) {
      await replace(subject, true, roleIds, null, at);
    },
  };
}
