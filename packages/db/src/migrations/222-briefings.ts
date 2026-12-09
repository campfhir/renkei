import { Kysely, sql } from 'kysely';

/**
 * A person's Home briefing: what changed in their tools since the last
 * one, written for them in the background twice a day.
 *
 * `briefings` holds one row per person: the latest briefing only (a new
 * one replaces it), and when the next is due. `content` is the briefing
 * document as JSON, sealed under the person's automation key like
 * everything else written for them while they are away. `next_run_at` is
 * what the sweep advances, under the same optimistic lock agent
 * schedules use; null means the person has turned their briefing off.
 * `running_since` marks one being written, and `last_error` says why the
 * last attempt left the old one standing.
 *
 * `briefing_digests` holds what each connector had to say, one row per
 * person and connector, also the latest only and also sealed. A briefing
 * is written from these, so a connector that could not be read this time
 * still contributes what it said last time.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('briefings')
    .addColumn('subject', 'text', (col) => col.primaryKey())
    .addColumn('content', 'text')
    .addColumn('generated_at', 'timestamptz')
    .addColumn('next_run_at', 'timestamptz')
    .addColumn('running_since', 'timestamptz')
    .addColumn('last_error', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('briefings_next_run_at_idx')
    .on('briefings')
    .column('next_run_at')
    .execute();

  await db.schema
    .createTable('briefing_digests')
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('connector', 'text', (col) => col.notNull())
    .addColumn('content', 'text', (col) => col.notNull())
    .addColumn('generated_at', 'timestamptz', (col) => col.notNull())
    .addPrimaryKeyConstraint('briefing_digests_pkey', ['subject', 'connector'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('briefing_digests').execute();
  await db.schema.dropTable('briefings').execute();
}
