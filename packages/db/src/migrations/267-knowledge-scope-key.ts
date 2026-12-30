import { type Kysely, sql } from 'kysely';

/**
 * `knowledge_chunks.scope_key`: the source a chunk came from (a Jira
 * project, a Confluence space, a SharePoint library or a OneDrive), as a
 * column the database can index.
 *
 * Until now the source lived only in `metadata`, under a key of each
 * provider's own, and two hot reads went looking for it there with nothing
 * to help them:
 *
 *   - A search keeps a person to the sources they took up. That was
 *     `metadata ->> key IN (…)`, checked row by row.
 *   - The Sources list counts each source's documents. That was a
 *     `GROUP BY metadata ->> key` over every chunk the provider has, for
 *     the whole organization, on every load and every poll, and is why the
 *     page's figures arrived long after the page did.
 *
 * Generated from `metadata` rather than written by the ingest, so it can
 * never disagree with the metadata the ACL gate and the purge read, and
 * every existing row has it the moment this runs (adding it rewrites the
 * table once, under a lock, for as long as that takes). `scopeKey` is the
 * key a source writes from here on; Jira and Confluence keep the keys
 * their rows already carry.
 *
 * The index holds `ref_id` too, so the count of a source's documents is
 * answered from the index alone.
 *
 * And for the other half of that list's read, what is still being indexed:
 * pending embedding jobs by provider and source. A job names its source in
 * its payload, a drive's at the top and Jira's and Confluence's under
 * `metadata`, beside the content waiting to be embedded. Counting them
 * read every pending job's whole payload to find it; from this index a
 * source's count never opens one.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE knowledge_chunks
      ADD COLUMN scope_key text GENERATED ALWAYS AS (
        COALESCE(
          metadata ->> 'scopeKey',
          CASE provider
            WHEN 'jira' THEN metadata ->> 'projectKey'
            WHEN 'confluence' THEN metadata ->> 'spaceId'
          END
        )
      ) STORED
  `.execute(db);
  await sql`
    CREATE INDEX idx_knowledge_chunks_scope
      ON knowledge_chunks (provider, scope_key, ref_id)
  `.execute(db);
  await sql`
    CREATE INDEX idx_embedding_jobs_pending_scope
      ON embedding_jobs (
        (payload ->> 'provider'),
        (COALESCE(
          payload ->> 'scopeKey',
          CASE payload ->> 'provider'
            WHEN 'jira' THEN payload #>> '{metadata,projectKey}'
            WHEN 'confluence' THEN payload #>> '{metadata,spaceId}'
          END
        ))
      ) WHERE status = 'pending'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_embedding_jobs_pending_scope`.execute(db);
  await sql`DROP INDEX IF EXISTS idx_knowledge_chunks_scope`.execute(db);
  await sql`ALTER TABLE knowledge_chunks DROP COLUMN scope_key`.execute(db);
}
