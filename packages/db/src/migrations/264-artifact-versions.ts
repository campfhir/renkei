import { type Kysely, sql } from 'kysely';

/**
 * `artifact_versions` — what a file was each time it changed. The
 * `artifacts` row stays the file as it is now; a row here is one state it
 * has been in, the current one included, numbered from 1 per artifact.
 *
 * A file gets its first rows the first time it changes: version 1 for
 * what it was (the bytes the artifact row pointed at, kept instead of
 * deleted) and version 2 for what it became. A file that never changed
 * has none, and reads as version 1.
 *
 * Each version's bytes are an object of their own in the blob store,
 * sealed under the artifact's own key like the current bytes. `summary`
 * says what kind of change it was ("Moved slide 3", "Restored version
 * 1") and never quotes the file, so it is in the clear. `author_kind`
 * tells a person's edit from one the model made for them; either way
 * `author_subject` is the person it was made as.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('artifact_versions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('artifact_id', 'uuid', (col) =>
      col.notNull().references('artifacts.id').onDelete('cascade')
    )
    .addColumn('version', 'integer', (col) => col.notNull().check(sql`version > 0`))
    .addColumn('blob_key', 'text', (col) => col.notNull())
    .addColumn('filename', 'text', (col) => col.notNull())
    .addColumn('content_type', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'bigint', (col) => col.notNull())
    .addColumn('author_subject', 'text', (col) => col.notNull())
    .addColumn('author_kind', 'text', (col) =>
      col.notNull().check(sql`author_kind IN ('person', 'model')`)
    )
    .addColumn('summary', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addUniqueConstraint('artifact_versions_one_per_number', ['artifact_id', 'version'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('artifact_versions').execute();
}
