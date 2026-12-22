import { Kysely, sql } from 'kysely';

/**
 * What people marked done on their Home briefing: one row per thing, its
 * words sealed under the person's automation key like the briefing's own,
 * since the agents worker reads them when it writes the next one. Rows
 * are dropped once they are too old to matter (@renkei/briefing's
 * DONE_DAYS).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('briefing_done')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('content', 'text', (col) => col.notNull())
    .addColumn('done_at', 'timestamptz', (col) => col.notNull())
    .execute();
  await sql`CREATE INDEX briefing_done_subject_idx ON briefing_done (subject, done_at)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('briefing_done').execute();
}
