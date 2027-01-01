import { Kysely, sql } from 'kysely';

/**
 * A password is typed with a username, and a person's email is a
 * separate thing that is theirs once verified.
 *
 * `password_credentials.email` becomes `username`: what the login is
 * called, chosen by the person, kept in lower case. It need not be an
 * address, and it says nothing about where the person is reached.
 *
 * `identities.email_verified_at` is when the person proved the address
 * is theirs; null until they have. Everyone already here when the rule
 * arrives is taken as verified, so that nobody is shut out by it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE password_credentials RENAME COLUMN email TO username`.execute(db);
  await db.schema.alterTable('identities').addColumn('email_verified_at', 'timestamptz').execute();
  await sql`UPDATE identities SET email_verified_at = now()`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('identities').dropColumn('email_verified_at').execute();
  await sql`ALTER TABLE password_credentials RENAME COLUMN username TO email`.execute(db);
}
