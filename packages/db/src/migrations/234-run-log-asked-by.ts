import { Kysely, sql } from 'kysely';

/**
 * Who gave a bot each task, kept as long as the task is counted.
 *
 * A run says who set it going (`agent_runs.triggered_by_subject`) and
 * which bots it came down through (`lineage`), but runs are pruned after
 * the organization's retention and the run log (083) is what a bot's
 * usage is counted from afterwards. The log said only what kind of thing
 * started a task, so "who used this bot" had no answer past retention,
 * and none at all for a bot shared with a colleague. Two columns:
 *
 *   - `asked_by_subject`: the person who asked, by message, from its page
 *     or through a tool. Null when nobody did: a watch, the clock,
 *     another system.
 *   - `asked_by_agent_id`: the bot that handed it the task, when one did.
 *     No foreign key: the log outlives the bots it names.
 *
 * Tasks still inside retention are filled in from their runs; older ones
 * stay unsaid, and the usage page counts them as asked by nobody it can
 * name.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE agent_run_log
      ADD COLUMN asked_by_subject text,
      ADD COLUMN asked_by_agent_id uuid
  `.execute(db);
  await sql`
    UPDATE agent_run_log AS log
       SET asked_by_subject = run.triggered_by_subject,
           asked_by_agent_id = CASE
             WHEN jsonb_typeof(run.lineage) = 'array' AND jsonb_array_length(run.lineage) > 0
               AND (run.lineage ->> -1) ~ '^[0-9a-fA-F-]{36}$'
             THEN (run.lineage ->> -1)::uuid
           END
      FROM agent_runs AS run
     WHERE run.id = log.run_id
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE agent_run_log DROP COLUMN asked_by_subject, DROP COLUMN asked_by_agent_id
  `.execute(db);
}
