import { Kysely, sql } from 'kysely';

/**
 * A machine signing in through the Renkei CLI (docs/cli.md, "Signing in").
 *
 * `renkei login` makes a row here before anybody is signed in: the public
 * key the machine just made, what it calls itself, the loopback port it
 * listens on, and the hash of a token only that machine holds. It then
 * points the person's browser at the row's page. The person, signed in
 * there, presses Accept: the page seals their user key to the machine's
 * public key, and the server writes a new session for them onto the row
 * beside it, with the hash of a one-time grant. The page sends the
 * browser to the machine's loopback port with the grant; the machine
 * shows the grant and its token, is handed the session and the key once,
 * and the row is emptied.
 *
 * The grant is what proves the machine: it only ever reaches the
 * loopback of the computer the accepting browser runs on.
 *
 * A machine the browser cannot reach (a remote one) asks with no port.
 * Its grant is then a short code the page shows and the person types
 * into the terminal; `claim_attempts` counts the wrong ones, and the
 * fifth closes the sign-in. A row lasts ten minutes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('cli_sign_ins')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('machine_token_hash', 'text', (col) => col.notNull())
    .addColumn('public_key', 'text', (col) => col.notNull())
    .addColumn('label', 'text', (col) => col.notNull())
    .addColumn('callback_port', 'integer')
    .addColumn('subject', 'text')
    .addColumn('session_id', 'text')
    .addColumn('sealed_key', 'text')
    .addColumn('grant_hash', 'text')
    .addColumn('claim_attempts', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('denied_at', 'timestamptz')
    .addColumn('consumed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('cli_sign_ins').execute();
}
