import { Kysely, sql } from 'kysely';

/**
 * The keys the app signs with as a client of another service (the
 * message service first): the public half as a JWK, published at
 * /api/auth/jwks for that service to check a signature against, and the
 * private half sealed under the org secrets key. The newest signs; an
 * older one stays published until it is removed, so a service that has
 * not yet read the new key still knows the old.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('message_signing_keys')
    .addColumn('kid', 'text', (col) => col.primaryKey())
    .addColumn('public_jwk', 'jsonb', (col) => col.notNull())
    .addColumn('sealed_private_key', 'text', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('message_signing_keys').execute();
}
