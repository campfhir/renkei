import { Kysely } from 'kysely';

/**
 * A pull-request subscription remembers the branch its pull request
 * comes from, so the chat's indicator can name the watch by it without
 * asking the host each time it is drawn.
 *
 * `pr_subscriptions.source_branch`: the pull request's source branch as
 * the host reported it when the chat subscribed. Null on rows from
 * before this column; the indicator then shows the number alone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('pr_subscriptions').addColumn('source_branch', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('pr_subscriptions').dropColumn('source_branch').execute();
}
