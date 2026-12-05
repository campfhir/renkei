import { Kysely, sql } from 'kysely';

/**
 * A source (a Jira project, a Confluence space, a SharePoint library) is
 * read once a round, with the connection of one of the people who have
 * it; when that connection fails the next person's is tried. Every watch
 * on a source polled it before, each with its own cursor.
 *
 * `reader_failed_at` is when a person's connection last failed to read the
 * source: such a row goes to the back of the readers, and comes forward
 * again once its connection reads.
 *
 * The cursor, the tallies and the status are the source's from here on,
 * written alike on each of its rows. This brings existing rows into line:
 * each source takes the state of its row that last read without failing.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('content_watches')
    .addColumn('reader_failed_at', 'timestamptz')
    .execute();
  await sql`
    UPDATE content_watches w
       SET cursor = s.cursor,
           last_synced_at = s.last_synced_at,
           last_run_items = s.last_run_items,
           total_items = s.total_items,
           sync_status = s.sync_status,
           last_error = s.last_error
      FROM (
        SELECT DISTINCT ON (provider, scope_type, scope_key) *
          FROM content_watches
         ORDER BY provider, scope_type, scope_key,
                  (sync_status = 'error'), last_synced_at DESC NULLS LAST, updated_at DESC, id
      ) s
     WHERE w.provider = s.provider
       AND w.scope_type = s.scope_type
       AND w.scope_key = s.scope_key
       AND w.id <> s.id
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE content_watches DROP COLUMN reader_failed_at`.execute(db);
}
