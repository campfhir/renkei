import { Kysely } from 'kysely';

/**
 * A link that lets its holder choose a new password for one password
 * login: the link carries a token, this holds its hash, who made it and
 * until when it is good. It works once. A new link for a login takes the
 * place of an earlier one.
 *
 * It changes the password and nothing else: the second step stays, and
 * is still asked for at the next sign-in.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('password_resets')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('token_hash', 'text', (col) => col.notNull().unique())
    .addColumn('login_id', 'uuid', (col) =>
      col.notNull().references('logins.id').onDelete('cascade')
    )
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('used_at', 'timestamptz')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('password_resets').execute();
}
