import { Kysely } from 'kysely';

/**
 * A person's own notes on what their chats carry of their teams
 * (`person_team_summaries`, migration 273): what they would correct or add
 * to the summary written for them. Kept beside it, sealed the same way.
 * The notes are read when the summary is rewritten and go into their
 * prompts as written.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('person_team_summaries').addColumn('notes', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('person_team_summaries').dropColumn('notes').execute();
}
