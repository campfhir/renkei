import { Kysely } from 'kysely';

/**
 * Local code projects: a code project whose files are on the person's own
 * machine rather than in a checkout on the sandbox worker.
 *
 * It is the same `chat_projects` row with `kind = 'code'` — instructions,
 * memory, toolset, sharing and chats as before — with `local` set and no
 * repository named on it: nothing is cloned, and no worktree is made for
 * its chats. The model's loop and its file tools run in the Renkei CLI on
 * that machine; the server keeps the chats' history and records each
 * turn. The files themselves are never stored here: the machine answers
 * for them while it is connected.
 *
 * `local` defaults to false, so every existing project is what it was.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('chat_projects')
    .addColumn('local', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('chat_projects').dropColumn('local').execute();
}
