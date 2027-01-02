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
    async deactivate(subject, by, at) {
      const result = await db()
        .updateTable('identities')
        .set({ deactivated_at: at, deactivated_by: by })
        .where('subject', '=', subject)
        .where('deactivated_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async reactivate(subject) {
      const result = await db()
        .updateTable('identities')
        .set({ deactivated_at: null, deactivated_by: null })
        .where('subject', '=', subject)
        .where('deactivated_at', 'is not', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async deactivatedAt(subject) {
      const row = await db()
        .selectFrom('identities')
        .select('deactivated_at')
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row?.deactivated_at ?? null;
    },
    async deactivatedSubjects() {
      const rows = await db()
        .selectFrom('identities')
        .select('subject')
        .where('deactivated_at', 'is not', null)
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async markSeen(subject, at) {
      // The row as it was, beside the update: a first sign-in is one that found no date.
      const result = await sql<{ seen_before: boolean }>`
        UPDATE identities
           SET last_seen_at = ${at},
               webhooks_stopped_at = CASE WHEN deactivated_at IS NOT NULL THEN webhooks_stopped_at END
          FROM (SELECT subject, last_seen_at FROM identities WHERE subject = ${subject} FOR UPDATE) AS before
         WHERE identities.subject = before.subject
        RETURNING before.last_seen_at IS NOT NULL AS seen_before
      `.execute(db());
      const row = result.rows[0];
      return row !== undefined && !row.seen_before;
    },
    async lastSeen() {
      const result = await sql<{ subject: string; last_seen_at: Date | null }>`
        SELECT identities.subject,
               GREATEST(identities.last_seen_at, max(sessions.last_used_at)) AS last_seen_at
          FROM identities
          LEFT JOIN sessions ON sessions.subject = identities.subject
         GROUP BY identities.subject
         ORDER BY identities.subject
      `.execute(db());
      return result.rows.map((row) => ({
        subject: row.subject,
        lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at) : null,
      }));
    },
    async stopWebhooks(subject, at) {
      const result = await db()
        .updateTable('identities')
        .set({ webhooks_stopped_at: at })
        .where('subject', '=', subject)
        .where('webhooks_stopped_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async webhooksStopped(subject) {
      const row = await db()
        .selectFrom('identities')
        .select(['webhooks_stopped_at', 'deactivated_at'])
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Boolean(row && (row.webhooks_stopped_at || row.deactivated_at));
    },
    async webhooksStoppedSubjects() {
      const rows = await db()
        .selectFrom('identities')
        .select('subject')
        .where((eb) =>
          eb.or([eb('webhooks_stopped_at', 'is not', null), eb('deactivated_at', 'is not', null)])
        )
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
    async distinctGroups() {
      const result = await sql<{ value: string }>`
        SELECT DISTINCT unnest(idp_groups) AS value FROM identities ORDER BY value
      `.execute(db());
      return result.rows.map((row) => row.value);
    },
  };
}
