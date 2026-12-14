import { type Kysely, sql } from 'kysely';

/**
 * What a project's SharePoint file is about.
 *
 * Once a file is in a project's SharePoint folder the organization's
 * model reads it and writes a title, a description and tags, which are
 * kept here beside the pointer and written to the library's columns in
 * SharePoint. `details_status` says where that stands: `pending` until
 * it has been tried, `running` while it is (since `details_at`), `done`,
 * `failed` when the file could not be read or described, `none` when it
 * has no text to describe. A person's own edit also ends at `done`.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_sharepoint_files')
    .addColumn('title', 'text')
    .addColumn('description', 'text')
    .addColumn('tags', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('details_status', 'text', (col) => col.notNull().defaultTo('pending'))
    .addColumn('details_at', 'timestamptz')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_sharepoint_files')
    .dropColumn('title')
    .dropColumn('description')
    .dropColumn('tags')
    .dropColumn('details_status')
    .dropColumn('details_at')
    .execute();
}
