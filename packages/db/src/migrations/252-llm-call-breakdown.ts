import { Kysely, sql } from 'kysely';

/**
 * What a call's tokens were spent on.
 *
 * `input_tokens` and `output_tokens` on the token ledger (085) stay the
 * provider's own totals. These columns are those totals shared out by what
 * the request and the reply were made of (@renkei/agent-llm's
 * usage-breakdown.ts): the nine `*_input_tokens` add up to `input_tokens`
 * and the three `*_output_tokens` to `output_tokens`, so a usage view can
 * say how much of a bill was the platform's own text, a person's words,
 * a tool's results or the model thinking.
 *
 *   platform         what the platform wrote and nobody typed
 *   tool_definition  the tools on offer: names, descriptions, schemas
 *   instruction      a space's or a bot's instructions
 *   memory           notes carried into every request
 *   file             files kept in context or attached
 *   summary          a folded history's summary
 *   user             what the person typed
 *   tool_result      what tools returned
 *   reply            the model's earlier replies, sent back as history
 *   response, thinking, tool_call   what it wrote this call
 *
 * NULL in all twelve means not broken down: rows written before this
 * migration, and calls whose caller keeps none. A row is broken down
 * whole or not at all.
 */
const COLUMNS = [
  'platform_input_tokens',
  'tool_definition_input_tokens',
  'instruction_input_tokens',
  'memory_input_tokens',
  'file_input_tokens',
  'summary_input_tokens',
  'user_input_tokens',
  'tool_result_input_tokens',
  'reply_input_tokens',
  'response_output_tokens',
  'thinking_output_tokens',
  'tool_call_output_tokens',
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const column of COLUMNS) {
    await sql`ALTER TABLE llm_calls ADD COLUMN ${sql.ref(column)} integer`.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const column of COLUMNS) {
    await sql`ALTER TABLE llm_calls DROP COLUMN ${sql.ref(column)}`.execute(db);
  }
}
