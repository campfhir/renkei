import { Kysely, sql } from 'kysely';

/**
 * A pull-request subscription belongs to the chat that asked for it, and
 * what arrives for it wakes that chat, rather than waiting for a person
 * to tick boxes on the Pulls page (which no longer has them).
 *
 * `pr_subscriptions`:
 * - `auto_fix` becomes `wake_chat`: an outcome opens a turn in the chat
 *   (a row that had auto-fix on meant exactly that, as a note).
 * - `watch_reviews`: a review submitted on the pull request counts too.
 * - `instruction_sealed`: what the person told the chat to do with an
 *   outcome ("merge on green, fix on red"), sealed under the chat's own
 *   key like its messages, so it reads back only where the chat does.
 *
 * `pr_pipeline_events` (now every kind of thing that arrived):
 * - `kind`: 'pipeline' or 'review'.
 * - `detail`: what a person reads about it — a review's reviewer, state
 *   and words, a run's link — beside the raw delivery.
 * - `wake_state`: null when the chat is not to be woken; 'pending' until
 *   the web app's sweep opens the turn (the worker that records it has no
 *   way to), then 'woken', or 'skipped' when the chat could not be.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE pr_subscriptions RENAME COLUMN auto_fix TO wake_chat`.execute(db);
  await db.schema
    .alterTable('pr_subscriptions')
    .addColumn('watch_reviews', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('instruction_sealed', 'text')
    .execute();

  await db.schema
    .alterTable('pr_pipeline_events')
    .addColumn('kind', 'varchar(20)', (col) =>
      col
        .notNull()
        .defaultTo('pipeline')
        .check(sql`kind IN ('pipeline', 'review')`)
    )
    .addColumn('detail', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('wake_state', 'varchar(20)', (col) =>
      col.check(sql`wake_state IN ('pending', 'woken', 'skipped')`)
    )
    .execute();

  // The sweep's own lookup: the few rows still waiting to wake a chat.
  await db.schema
    .createIndex('idx_pr_pipeline_events_pending_wake')
    .on('pr_pipeline_events')
    .columns(['observed_at', 'id'])
    .where(sql.ref('wake_state'), '=', 'pending')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('idx_pr_pipeline_events_pending_wake').execute();
  await db.schema
    .alterTable('pr_pipeline_events')
    .dropColumn('wake_state')
    .dropColumn('detail')
    .dropColumn('kind')
    .execute();
  await db.schema
    .alterTable('pr_subscriptions')
    .dropColumn('instruction_sealed')
    .dropColumn('watch_reviews')
    .execute();
  await sql`ALTER TABLE pr_subscriptions RENAME COLUMN wake_chat TO auto_fix`.execute(db);
}
