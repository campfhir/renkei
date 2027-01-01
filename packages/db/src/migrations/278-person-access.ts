import { Kysely, sql } from 'kysely';

/**
 * What a person may do becomes the person's own, whichever way they sign in.
 *
 * Until now roles were read off the organization's identity provider at
 * each sign-in and lived only on the session. `person_access` holds them
 * against the person instead: `roles` are what an administrator gave them
 * in Renkei; `idp_roles` are what the organization's provider said at
 * their last sign-in through it, kept here so a person who signs in some
 * other way has them too. The second is the old mapping on its way out:
 * when roles are given in Renkei alone, the column goes.
 *
 * `areas` names the parts of the app the person may use; NULL is all of
 * them, which is everyone there is today. A session carries a copy
 * (`sessions.areas`), as it carries the roles.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('person_access')
    .addColumn('subject', 'text', (col) => col.primaryKey())
    .addColumn('roles', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('idp_roles', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('areas', sql`text[]`)
    .addColumn('updated_by', 'text')
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
  await db.schema
    .alterTable('sessions')
    .addColumn('areas', sql`text[]`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('sessions').dropColumn('areas').execute();
  await db.schema.dropTable('person_access').execute();
}
