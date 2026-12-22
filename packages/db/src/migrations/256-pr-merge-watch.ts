import { Kysely, sql } from 'kysely';

/**
 * A pull request watch carries on past the merge, to the pipeline the
 * merge starts on the branch it went into (a deploy to sandbox, say).
 *
 * `pr_subscriptions.merge_commit` and `merge_branch`: the commit the merge
 * made and the branch it is on, set when a watched pull request merges —
 * by the chat, by the watch itself on a green pipeline, or on the host.
 * Both null while the pull request is open; set, the watch hears that
 * commit's pipeline instead of the pull request's
 * (apps/worker/src/handlers/pr-pipeline-events.ts).
 *
 * `pr_pipeline_events.kind` gains 'merge_pipeline': how that pipeline
 * ended, which wakes the chat as a pull request's own pipeline does.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('pr_subscriptions')
    .addColumn('merge_commit', 'text')
    .addColumn('merge_branch', 'text')
    .execute();
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review', 'stopped', 'closed', 'merge_pipeline'))`.execute(
    db
  );
}

/** Those rows go with the kind; a watch past its merge has nothing left to hear, and ends. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM pr_pipeline_events WHERE kind = 'merge_pipeline'`.execute(db);
  await sql`ALTER TABLE pr_pipeline_events DROP CONSTRAINT pr_pipeline_events_kind_check`.execute(
    db
  );
  await sql`ALTER TABLE pr_pipeline_events ADD CONSTRAINT pr_pipeline_events_kind_check CHECK (kind IN ('pipeline', 'review', 'stopped', 'closed'))`.execute(
    db
  );
  await sql`UPDATE pr_subscriptions SET status = 'resolved' WHERE status = 'active' AND merge_commit IS NOT NULL`.execute(
    db
  );
  await db.schema
    .alterTable('pr_subscriptions')
    .dropColumn('merge_commit')
    .dropColumn('merge_branch')
    .execute();
}
