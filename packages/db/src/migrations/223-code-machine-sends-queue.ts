import { Kysely } from 'kysely';

/**
 * Whether a connected machine sends its chats' queue (`sends_queue`).
 *
 * A local code project's chat can be open on the page and in the Renkei
 * CLI at once, and both used to send the next queued message when a
 * reply ended — whichever got there first. The CLI's full screen now
 * says, when it connects, that it sends the queue; while such a machine
 * is connected the page holds back, so the machine wins the tie and a
 * message is never sent twice. A CLI that prints plain lines does not
 * send the queue, and the page sends it as before.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('code_machines')
    .addColumn('sends_queue', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('code_machines').dropColumn('sends_queue').execute();
}
