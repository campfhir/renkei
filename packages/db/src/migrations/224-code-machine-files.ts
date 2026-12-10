import { Kysely, sql } from 'kysely';

/**
 * A local code project's files, as its page shows them.
 *
 * - `code_machines.disconnected_at`: a machine's row stays when its CLI
 *   goes, so the project page can still say which folder on which
 *   machine the project is in; a connected machine is one whose row has
 *   none (and was seen lately).
 * - `code_machines.files_changed_at`: when the CLI last said the folder
 *   changed. Only that: nothing of what changed is kept here. A page open
 *   on the files reads the folders and the file it shows again.
 * - `code_machine_calls.chat_id` may be null: a call the page makes
 *   itself (list a folder, read or save a file) belongs to no chat. Its
 *   input and answer are sealed under the project's key instead.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('code_machines')
    .addColumn('disconnected_at', 'timestamptz')
    .addColumn('files_changed_at', 'timestamptz')
    .execute();
  await db.schema
    .alterTable('code_machine_calls')
    .alterColumn('chat_id', (col) => col.dropNotNull())
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM code_machine_calls WHERE chat_id IS NULL`.execute(db);
  await db.schema
    .alterTable('code_machine_calls')
    .alterColumn('chat_id', (col) => col.setNotNull())
    .execute();
  await sql`DELETE FROM code_machines WHERE disconnected_at IS NOT NULL`.execute(db);
  await db.schema
    .alterTable('code_machines')
    .dropColumn('files_changed_at')
    .dropColumn('disconnected_at')
    .execute();
}
