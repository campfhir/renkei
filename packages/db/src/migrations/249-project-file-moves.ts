import type { Kysely } from 'kysely';

/**
 * A project's file on its way to SharePoint.
 *
 * Once a project has a SharePoint folder, the files it already held in
 * the library are copied there in the background, one transfer each
 * (file_transfers). `project_files.move_transfer_id` names the transfer
 * that is moving the file, so the project can show how far it has got;
 * when the copy is in SharePoint the row gives way to one in
 * `project_sharepoint_files`.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_files')
    .addColumn('move_transfer_id', 'uuid', (col) =>
      col.references('file_transfers.id').onDelete('set null')
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('project_files').dropColumn('move_transfer_id').execute();
}
