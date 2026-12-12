import { Kysely, sql } from 'kysely';

/**
 * A task gets a name.
 *
 * `agent_runs.title`: a few plain words naming what the task is ("Reply
 * to Acme about the invoice"), shown wherever a task is listed. Until now
 * a task had no name of its own, because what it was asked and what it
 * answered are sealed with its owner's key, and screens named it by how
 * it reached the agent ("Asked in a chat"). A name is not treated as
 * sensitive: it is stored in the clear so a list can show it without a
 * key, and an operator's queue shows it too.
 *
 * Null for every task from before this, and for one nothing has named
 * yet: a task started by hand or by a schedule has no name until the
 * agent gives it one when it finishes. Screens fall back to how the task
 * reached the agent.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('agent_runs').addColumn('title', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agent_runs DROP COLUMN title`.execute(db);
}
