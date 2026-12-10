import { Kysely, sql } from 'kysely';

/**
 * `chat_turns.send_id`: the id the sending client gave the message that
 * opened the turn (the page's composer, the Renkei CLI), kept with the
 * turn. A send retried after its answer was lost — a dropped connection,
 * a server restarting — names the same id, and is answered with the turn
 * it already opened instead of posting the message again. Unique within a
 * chat; null for a turn opened without one (an older client, a task's
 * wake, a resumed reply).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('chat_turns').addColumn('send_id', 'uuid').execute();
  await sql`
    CREATE UNIQUE INDEX chat_turns_send_id
      ON chat_turns (chat_id, send_id)
      WHERE send_id IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS chat_turns_send_id`.execute(db);
  await db.schema.alterTable('chat_turns').dropColumn('send_id').execute();
}
