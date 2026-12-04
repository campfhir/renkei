import { Kysely, sql } from 'kysely';

/**
 * A pull-request subscription ends on its own. Until now one lasted until
 * its chat unsubscribed, so a watch on a pull request whose repository
 * never delivered anything (a Bitbucket repository with no webhook to
 * Renkei) stayed active for good, and so did one on a pull request that
 * was merged or closed with nobody to say so.
 *
 * `pr_subscriptions`:
 * - `expires_at`: when the watch ends if nothing more arrives. Set when
 *   the chat subscribes and pushed out by each thing that arrives; the
 *   web app's sweep ends what is past it (apps/web/lib/code/pr-expiry.ts).
 *   Rows that are active today get the full window from now.
 * - `status` may be 'expired': the watch ran out with the pull request
 *   still open. One that ended because the pull request was merged or
 *   closed is 'resolved', which the column allowed and nothing wrote.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('pr_subscriptions')
    .addColumn('expires_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`NOW() + INTERVAL '7 days'`)
    )
    .execute();

  await sql`ALTER TABLE pr_subscriptions DROP CONSTRAINT pr_subscriptions_status_check`.execute(db);
  await sql`ALTER TABLE pr_subscriptions ADD CONSTRAINT pr_subscriptions_status_check
    CHECK (status IN ('active', 'resolved', 'canceled', 'expired'))`.execute(db);

  // The sweep's own lookup: the active rows, soonest to end first.
  await db.schema
    .createIndex('idx_pr_subscriptions_expiry')
    .on('pr_subscriptions')
    .columns(['expires_at', 'id'])
    .where(sql.ref('status'), '=', 'active')
    .execute();

  // The indicator's lookup: what one chat is watching.
  await db.schema
    .createIndex('idx_pr_subscriptions_chat')
    .on('pr_subscriptions')
    .columns(['chat_id'])
    .where(sql.ref('status'), '=', 'active')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('idx_pr_subscriptions_chat').execute();
  await db.schema.dropIndex('idx_pr_subscriptions_expiry').execute();
  await sql`UPDATE pr_subscriptions SET status = 'canceled' WHERE status = 'expired'`.execute(db);
  await sql`ALTER TABLE pr_subscriptions DROP CONSTRAINT pr_subscriptions_status_check`.execute(db);
  await sql`ALTER TABLE pr_subscriptions ADD CONSTRAINT pr_subscriptions_status_check
    CHECK (status IN ('active', 'resolved', 'canceled'))`.execute(db);
  await db.schema.alterTable('pr_subscriptions').dropColumn('expires_at').execute();
}
