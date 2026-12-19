import { Kysely, sql } from 'kysely';

/**
 * Which chat a model call was made in.
 *
 * A chat's turns keep their token totals on `chat_turns`, which is where
 * usage reads tokens by surface (a chat, a chat space, a code space). The
 * totals there are input and output alone: how much of the input the
 * provider served from its cache, or wrote to it, is on the token ledger,
 * and the ledger did not say which chat a call belonged to. With the chat
 * on the row, a surface's tokens can be told apart the way the provider
 * bills them.
 *
 * NULL for a call made outside a chat (a bot's run, a title, a briefing)
 * and for rows written before this migration. No foreign key: the ledger
 * outlives a deleted chat.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE llm_calls ADD COLUMN chat_id uuid`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE llm_calls DROP COLUMN chat_id`.execute(db);
}
