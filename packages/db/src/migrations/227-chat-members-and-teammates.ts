import { Kysely, sql } from 'kysely';

/**
 * Bots as teammates in a chat.
 *
 * `chat_members`: the agents that have been added to a chat. A person adds
 * one by naming it with @, from the chat's Add dialog, or by saying yes
 * when the chat offers one; from then on the chat may hand it work without
 * asking again, and the agents in a chat may hand work to each other.
 * Deleted with its chat or its agent.
 *
 * `chat_agent_asks.asked_by_run_id`: set when the task was handed on by
 * another agent's run in the same chat and not by a call in the thread.
 * The thread draws such an ask under the ask that run answers. The ask
 * outlives the run that made it (set null), so the reply stays readable.
 *
 * `agents.teammates`: the other agents this one works with, by id. A run
 * is told who they are and what each does, and may hand one a task. Ids
 * of agents that are gone are skipped where the list is read.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('chat_members')
    .addColumn('chat_id', 'uuid', (col) => col.notNull().references('chats.id').onDelete('cascade'))
    .addColumn('agent_id', 'uuid', (col) =>
      col.notNull().references('agents.id').onDelete('cascade')
    )
    .addColumn('added_by', 'varchar(255)', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addPrimaryKeyConstraint('chat_members_pkey', ['chat_id', 'agent_id'])
    .execute();
  await db.schema
    .createIndex('idx_chat_members_agent')
    .on('chat_members')
    .columns(['agent_id'])
    .execute();

  await db.schema
    .alterTable('chat_agent_asks')
    .addColumn('asked_by_run_id', 'uuid', (col) =>
      col.references('agent_runs.id').onDelete('set null')
    )
    .execute();
  await sql`CREATE INDEX idx_chat_agent_asks_asked_by_run ON chat_agent_asks (asked_by_run_id) WHERE asked_by_run_id IS NOT NULL`.execute(
    db
  );

  await db.schema
    .alterTable('agents')
    .addColumn('teammates', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agents DROP COLUMN teammates`.execute(db);
  await sql`ALTER TABLE chat_agent_asks DROP COLUMN asked_by_run_id`.execute(db);
  await db.schema.dropTable('chat_members').execute();
}
