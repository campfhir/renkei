import { Kysely, sql } from 'kysely';

/**
 * The organization's logo on the sign-in page: one for a light page and,
 * where it differs, one for a dark page. The picture itself, base64, and
 * what kind it is; it is served to signed-out browsers, so nothing else
 * is kept with it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('sign_in_logos')
    .addColumn('theme', 'text', (col) => col.primaryKey().check(sql`theme in ('light', 'dark')`))
    .addColumn('content_type', 'text', (col) => col.notNull())
    .addColumn('data', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('sign_in_logos').execute();
}
