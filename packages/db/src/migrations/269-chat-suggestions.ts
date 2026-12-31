import { Kysely, sql } from 'kysely';

/**
 * The prompts a chat suggests over its box: up to three things the person
 * might ask next, written by the model from the conversation so far.
 *
 * One row per chat holds the latest set, sealed under the chat's key (a
 * suggestion repeats what the chat is about), beside the `seq` of the last
 * message it was written after. A set written after an older message is
 * stale: the chat has moved on, and the page asks for a new one. No row
 * means none has been written yet.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('chat_suggestions')
    .addColumn('chat_id', 'uuid', (col) =>
      col.primaryKey().references('chats.id').onDelete('cascade')
    )
    .addColumn('after_seq', 'integer', (col) => col.notNull())
    .addColumn('content', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('chat_suggestions').execute();
}
