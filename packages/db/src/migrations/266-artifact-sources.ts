import { type Kysely, sql } from 'kysely';

/**
 * `artifact_sources` — where a file in the Library was copied from. A
 * file copied in from SharePoint or OneDrive is a file of its own here,
 * edited and versioned like any other; this row is how it finds its way
 * back: the drive and item it came from, the address a person opens the
 * original at, and the connection that read it (`organization_account_id`
 * when an organization's account did, a person's own otherwise).
 *
 * `content_tag` is the original's content as it was when this file last
 * matched it (Graph's cTag): when the copy was taken, and after each save
 * back. An original whose tag has moved on was changed by someone else.
 *
 * `saved_version` is the version of the file here that was last written
 * over the original, and `saved_at` when; both null until it is saved
 * back once. One source per file, gone with it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('artifact_sources')
    .addColumn('artifact_id', 'uuid', (col) =>
      col.primaryKey().references('artifacts.id').onDelete('cascade')
    )
    .addColumn('connector', 'text', (col) =>
      col.notNull().check(sql`connector IN ('sharepoint', 'onedrive')`)
    )
    .addColumn('drive_id', 'text', (col) => col.notNull())
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('web_url', 'text', (col) => col.notNull())
    .addColumn('organization_account_id', 'uuid')
    .addColumn('content_tag', 'text')
    .addColumn('saved_version', 'integer')
    .addColumn('saved_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('artifact_sources').execute();
}
