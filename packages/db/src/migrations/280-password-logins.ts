import { Kysely, sql } from 'kysely';

/**
 * A person may sign in with a password kept here, and then never with
 * the password alone: a second step is always asked for.
 *
 * A password is one more login of a person (`logins`, provider
 * `password`), and `password_credentials` holds what that login is
 * checked against: the address it is typed with, a scrypt hash, and how
 * many wrong tries it has seen, with the time until which it is locked.
 *
 * The second step is the person's, whichever login asks for it: an
 * authenticator app (`totp_secrets`: the secret sealed with the app's
 * key, unconfirmed until a first code proves the app has it, and the
 * last time step used so that no code works twice) or any number of
 * passkeys (`passkeys`). `recovery_codes` are the way back in when both
 * are lost: hashes, each good once.
 *
 * `sign_in_attempts` is a password that was right, waiting for its
 * second step: the browser holds a token, this holds its hash, who it is
 * and what they must still do. It lives ten minutes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('password_credentials')
    .addColumn('login_id', 'uuid', (col) =>
      col.primaryKey().references('logins.id').onDelete('cascade')
    )
    .addColumn('email', 'text', (col) => col.notNull().unique())
    .addColumn('password_hash', 'text', (col) => col.notNull())
    .addColumn('changed_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('failed_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('locked_until', 'timestamptz')
    .execute();

  await db.schema
    .createTable('totp_secrets')
    .addColumn('subject', 'text', (col) => col.primaryKey())
    .addColumn('secret', 'text', (col) => col.notNull())
    .addColumn('confirmed_at', 'timestamptz')
    .addColumn('last_step', 'bigint', (col) => col.notNull().defaultTo(0))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createTable('passkeys')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('credential_id', 'text', (col) => col.notNull().unique())
    .addColumn('public_key', 'text', (col) => col.notNull())
    .addColumn('counter', 'bigint', (col) => col.notNull().defaultTo(0))
    .addColumn('transports', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('last_used_at', 'timestamptz')
    .execute();
  await db.schema.createIndex('passkeys_subject_idx').on('passkeys').column('subject').execute();

  await db.schema
    .createTable('recovery_codes')
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('code_hash', 'text', (col) => col.notNull())
    .addColumn('used_at', 'timestamptz')
    .addPrimaryKeyConstraint('recovery_codes_pkey', ['subject', 'code_hash'])
    .execute();

  await db.schema
    .createTable('sign_in_attempts')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('token_hash', 'text', (col) => col.notNull().unique())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('login_id', 'uuid', (col) =>
      col.notNull().references('logins.id').onDelete('cascade')
    )
    .addColumn('stage', 'text', (col) =>
      col.notNull().check(sql`stage IN ('second-step', 'enroll')`)
    )
    .addColumn('challenge', 'text')
    .addColumn('return_path', 'text')
    .addColumn('failed_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sign_in_attempts').execute();
  await db.schema.dropTable('recovery_codes').execute();
  await db.schema.dropTable('passkeys').execute();
  await db.schema.dropTable('totp_secrets').execute();
  await db.schema.dropTable('password_credentials').execute();
  await sql`DELETE FROM logins WHERE provider = 'password'`.execute(db);
}
