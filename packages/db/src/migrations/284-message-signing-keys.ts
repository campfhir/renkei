import { Kysely, sql } from 'kysely';

/**
 * The keys the app signs with as a client of another service (the
 * message service first): the public half as a JWK, published at
 * /api/auth/jwks for that service to check a signature against, and the
 * private half sealed under the org secrets key. A key signs from
 * `signs_from` until `expires_at`: the one made to follow it is published
 * a while before it signs, so a service that read the key set earlier
 * knows it by the time it is shown it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('message_signing_keys')
    .addColumn('kid', 'text', (col) => col.primaryKey())
    .addColumn('public_jwk', 'jsonb', (col) => col.notNull())
    .addColumn('sealed_private_key', 'text', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('signs_from', 'timestamptz', (col) => col.notNull())
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('message_signing_keys').execute();
}
