import { Kysely, sql } from 'kysely';

/**
 * A pull request watch's record can hold the person stopping it.
 *
 * `pr_pipeline_events.kind` was checked to be 'pipeline' or 'review':
 * what arrived for the watch. Stopping a watch from the indicator above
 * the message box is now recorded there too, as kind 'stopped' waiting to
 * wake the chat, so the chat is told and answers (lib/code/pr-wakes.ts).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review', 'stopped'))`.execute(
    db
  );
}

/** A stop was never something that arrived: those rows go with the kind. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM pr_pipeline_events WHERE kind = 'stopped'`.execute(db);
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review'))`.execute(
    db
  );
}
