import type { Kysely, Selectable } from 'kysely';
import type { DB, PersonAccess } from '../../../db.types';
import type { PersonAccessRecord, PersonAccessStore } from './types';

function accessOf(row: Selectable<PersonAccess>): PersonAccessRecord {
  return {
    subject: row.subject,
    roles: row.roles,
    idpRoles: row.idp_roles,
    areas: row.areas,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export function postgresPersonAccess(db: () => Kysely<DB>): PersonAccessStore {
  return {
    async get(subject) {
      const row = await db()
        .selectFrom('person_access')
        .selectAll()
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? accessOf(row) : null;
    },
    async list() {
      const rows = await db().selectFrom('person_access').selectAll().orderBy('subject').execute();
      return rows.map(accessOf);
    },
    async give({ subject, roles, areas, by, at }) {
      const given = { roles, areas, updated_by: by, updated_at: at };
      await db()
        .insertInto('person_access')
        .values({ subject, ...given })
        .onConflict((oc) => oc.column('subject').doUpdateSet(given))
        .execute();
    },
    async recordIdpRoles(subject, roles, at) {
      // A first sign-in leaves `updated_by` empty: nobody gave anything yet.
      await db()
        .insertInto('person_access')
        .values({ subject, idp_roles: roles, updated_at: at })
        .onConflict((oc) => oc.column('subject').doUpdateSet({ idp_roles: roles }))
        .execute();
    },
  };
}
