import { Kysely, sql } from 'kysely';

/**
 * A run token says who the task is for, when that is not the bot's owner.
 *
 * A bot works as its owner whoever asked (`subject` is the owner). An
 * organization's connector account (231) is open to the people an admin
 * named, and a bot shared with somebody else must not be a way around
 * that list: for a task a person other than the owner started, the MCP
 * gateway offers an organization account only when that person may use
 * it too. `asked_by` is that person's subject.
 *
 * NULL is everything else: the owner's own tasks, a schedule or an event,
 * a chat turn, an MCP client's token. Those are judged by `subject` alone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE oauth_access_tokens ADD COLUMN asked_by text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE oauth_access_tokens DROP COLUMN asked_by`.execute(db);
}
