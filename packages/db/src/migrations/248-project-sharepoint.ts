import { type Kysely, sql } from 'kysely';

/**
 * A project's files in SharePoint.
 *
 * `project_sharepoint_folders` is the folder a project keeps its
 * documents in, chosen by its project manager: the drive (a document
 * library) and the folder's item in it, with the names it was chosen
 * under for showing where files go without asking SharePoint.
 *
 * `project_sharepoint_files` are the files the project put there. The
 * file itself is SharePoint's; a row is the project's pointer to it,
 * with the name, size and link it had when it was added.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_sharepoint_folders')
    .addColumn('project_id', 'uuid', (col) =>
      col.primaryKey().references('projects.id').onDelete('cascade')
    )
    .addColumn('drive_id', 'text', (col) => col.notNull())
    .addColumn('folder_id', 'text', (col) => col.notNull())
    .addColumn('site_name', 'text', (col) => col.notNull())
    .addColumn('library_name', 'text', (col) => col.notNull())
    // The folder's path inside the library; empty for the library's top.
    .addColumn('folder_path', 'text', (col) => col.notNull())
    .addColumn('web_url', 'text', (col) => col.notNull())
    .addColumn('set_by', 'text', (col) => col.notNull())
    .addColumn('set_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createTable('project_sharepoint_files')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('drive_id', 'text', (col) => col.notNull())
    .addColumn('item_id', 'text', (col) => col.notNull())
    .addColumn('filename', 'text', (col) => col.notNull())
    .addColumn('content_type', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'bigint', (col) => col.notNull())
    .addColumn('web_url', 'text', (col) => col.notNull())
    .addColumn('added_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('project_sharepoint_files_item_key', ['project_id', 'drive_id', 'item_id'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_sharepoint_files').execute();
  await db.schema.dropTable('project_sharepoint_folders').execute();
}
