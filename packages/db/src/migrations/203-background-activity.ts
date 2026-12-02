import { Kysely, sql } from 'kysely';

/**
 * What a chat has going on in the background, for the indicator above
 * the message box.
 *
 * `chat_subagent_runs.task_id` and `background`: a sub-agent handed a
 * task of the chat's list records which one, and whether its delegating
 * call answered at once and left it working. The thread could tell both
 * only from the call's input, which a chat that is idle has no stream to
 * read; with them the runs still working behind a chat are one query.
 * Null and false on runs from before this, which were never listed.
 *
 * `chat_task_waits.reason`: what a sleeping chat is waiting for, in the
 * model's words ("the staging pipeline"), sealed like the chat's
 * messages. Null when it gave none, and on a wait on tasks, which says
 * what it waits for by naming them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE chat_subagent_runs
      ADD COLUMN task_id uuid,
      ADD COLUMN background boolean NOT NULL DEFAULT false
  `.execute(db);
  await sql`
    CREATE INDEX chat_subagent_runs_background_idx
      ON chat_subagent_runs (chat_id, started_at)
      WHERE background
  `.execute(db);
  await sql`ALTER TABLE chat_task_waits ADD COLUMN reason text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE chat_task_waits DROP COLUMN IF EXISTS reason`.execute(db);
  await sql`DROP INDEX IF EXISTS chat_subagent_runs_background_idx`.execute(db);
  await sql`
    ALTER TABLE chat_subagent_runs
      DROP COLUMN IF EXISTS background,
      DROP COLUMN IF EXISTS task_id
  `.execute(db);
}
