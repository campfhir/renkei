import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { IdentityRecord, IdentityStore } from './types';

const COLUMNS = ['subject', 'email', 'display_name', 'idp_groups'] as const;

function record(row: {
  subject: string;
  email: string;
  display_name: string | null;
  idp_groups: string[] | null;
}): IdentityRecord {
  return {
    subject: row.subject,
    email: row.email,
    displayName: row.display_name,
    idpGroups: row.idp_groups ?? [],
  };
}

export function postgresIdentities(db: () => Kysely<DB>): IdentityStore {
  return {
    async get(subject) {
      const row = await db()
        .selectFrom('identities')
        .select(COLUMNS)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? record(row) : null;
    },
    async findByEmail(email) {
      const rows = await db()
        .selectFrom('identities')
        .select(COLUMNS)
        .where('email', '=', email)
        .orderBy('subject')
        .limit(2)
        .execute();
      return rows.length === 1 ? record(rows[0]) : null;
    },
    async upsert({ subject, email, displayName, idpGroups }) {
      await db()
        .insertInto('identities')
        .values({ subject, email, display_name: displayName, idp_groups: idpGroups })
        .onConflict((oc) =>
          oc.columns(['subject']).doUpdateSet({
            email,
            email_verified_at: sql<Date | null>`CASE WHEN lower(identities.email) = lower(excluded.email) THEN identities.email_verified_at END`,
            display_name: displayName,
            idp_groups: idpGroups,
            updated_at: new Date().toISOString(),
          })
        )
        .execute();
    },
    async emailVerifiedAt(subject) {
      const row = await db()
        .selectFrom('identities')
        .select('email_verified_at')
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row?.email_verified_at ?? null;
    },
    async setEmailVerified(subject, email, at) {
      const result = await db()
        .updateTable('identities')
        .set({ email, email_verified_at: at, updated_at: at })
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async verifiedEmailHolder(email) {
      const row = await db()
        .selectFrom('identities')
        .select('subject')
        .where(sql<string>`lower(email)`, '=', email.toLowerCase())
        .where('email_verified_at', 'is not', null)
        .orderBy('subject')
        .executeTakeFirst();
      return row?.subject ?? null;
    },
    async unverifiedSubjects() {
      const rows = await db()
        .selectFrom('identities')
        .select('subject')
        .where('email_verified_at', 'is', null)
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async setExternal(subject, external) {
      const result = await db()
        .updateTable('identities')
        .set({ external })
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async externalSubjects() {
      const rows = await db()
        .selectFrom('identities')
        .select('subject')
        .where('external', '=', true)
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async clearGroups(subject) {
      await db()
        .updateTable('identities')
        .set({ idp_groups: [], updated_at: new Date().toISOString() })
        .where('subject', '=', subject)
        .execute();
    },
    async list() {
      const rows = await db()
        .selectFrom('identities')
        .select(COLUMNS)
        .orderBy('display_name', 'asc')
        .orderBy('email', 'asc')
        .execute();
      return rows.map(record);
    },
    async listBySubjects(subjects) {
      const unique = [...new Set(subjects)];
      if (unique.length === 0) return [];
      const rows = await db()
        .selectFrom('identities')
        .select(COLUMNS)
        .where('subject', 'in', unique)
        .orderBy('subject')
        .execute();
      return rows.map(record);
    },
    async distinctGroups() {
      const result = await sql<{ value: string }>`
        SELECT DISTINCT unnest(idp_groups) AS value FROM identities ORDER BY value
      `.execute(db());
      return result.rows.map((row) => row.value);
    },
  };
}
