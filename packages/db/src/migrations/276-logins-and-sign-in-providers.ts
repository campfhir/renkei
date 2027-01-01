import { Kysely, sql } from 'kysely';

/**
 * A person may sign in more than one way, and people from outside the
 * organization sign in at all.
 *
 * `logins` says which person a sign-in is: the provider it came through,
 * the issuer that vouched for it and the id that issuer gave the account,
 * against the `subject` every other table knows the person by. A person
 * who has only ever signed in through the organization's own provider has
 * the subject that provider gave them, as before, and gets their row here
 * at their next sign-in. A sign-in through any other provider is somebody
 * only when a row here says who; nothing is matched by email.
 *
 * `sign_in_providers` holds the organization's registration with each
 * provider it offers beside its own (`oidc_config` stays the
 * organization's, and the only one that gives roles and groups): one row
 * per provider, the client secret sealed.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('logins')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('provider', 'text', (col) => col.notNull())
    .addColumn('issuer', 'text', (col) => col.notNull())
    .addColumn('external_id', 'text', (col) => col.notNull())
    .addColumn('email', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('last_used_at', 'timestamptz')
    .addUniqueConstraint('logins_account_key', ['provider', 'issuer', 'external_id'])
    .execute();
  await db.schema.createIndex('logins_subject_idx').on('logins').column('subject').execute();

  await db.schema
    .createTable('sign_in_providers')
    .addColumn('provider', 'text', (col) => col.primaryKey())
    .addColumn('client_id', 'text', (col) => col.notNull())
    .addColumn('client_secret', 'text', (col) => col.notNull())
    .addColumn('enabled', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sign_in_providers').execute();
  await db.schema.dropTable('logins').execute();
}
