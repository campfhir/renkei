import { Kysely, sql } from 'kysely';

/**
 * A pull request watch's record can hold the pull request being closed.
 *
 * `pr_pipeline_events.kind` was checked to be 'pipeline', 'review' or
 * 'stopped'. A watched pull request being merged or declined on its host
 * is now recorded there too, as kind 'closed' waiting to wake the chat,
 * so the chat is told and decides what is left to do
 * (apps/worker/src/handlers/pr-pipeline-events.ts).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review', 'stopped', 'closed'))`.execute(
    db
  );
}

/** Those rows go with the kind. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM pr_pipeline_events WHERE kind = 'closed'`.execute(db);
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review', 'stopped'))`.execute(
    db
  );
}
