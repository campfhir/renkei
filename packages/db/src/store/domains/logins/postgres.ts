import type { Kysely, Selectable } from 'kysely';
import type { DB, Logins } from '../../../db.types';
import type { LoginAccount, LoginRecord, LoginStore } from './types';

function loginOf(row: Selectable<Logins>): LoginRecord {
  return {
    id: row.id,
    subject: row.subject,
    provider: row.provider,
    issuer: row.issuer,
    externalId: row.external_id,
    email: row.email,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export function postgresLogins(db: () => Kysely<DB>): LoginStore {
  const find = async (account: LoginAccount) => {
    const row = await db()
      .selectFrom('logins')
      .selectAll()
      .where('provider', '=', account.provider)
      .where('issuer', '=', account.issuer)
      .where('external_id', '=', account.externalId)
      .executeTakeFirst();
    return row ? loginOf(row) : null;
  };

  return {
    find,
    async createIfAbsent(login) {
      const row = await db()
        .insertInto('logins')
        .values({
          id: login.id,
          subject: login.subject,
          provider: login.provider,
          issuer: login.issuer,
          external_id: login.externalId,
          email: login.email,
        })
        .onConflict((oc) => oc.constraint('logins_account_key').doNothing())
        .returningAll()
        .executeTakeFirst();
      if (row) return loginOf(row);
      const standing = await find(login);
      if (!standing) throw new Error('a login was neither created nor found');
      return standing;
    },
    async listForSubject(subject) {
      const rows = await db()
        .selectFrom('logins')
        .selectAll()
        .where('subject', '=', subject)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(loginOf);
    },
    async touch(id, at, email) {
      await db()
        .updateTable('logins')
        .set({ last_used_at: at, email })
        .where('id', '=', id)
        .execute();
    },
    async remove(subject, id) {
      const result = await db()
        .deleteFrom('logins')
        .where('id', '=', id)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
  };
}
