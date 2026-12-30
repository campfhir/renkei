import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { REBUILD_RESET, contentWatchFromRow, contentWatchSyncStateFromRow } from './record';
import type { ContentSourceDue, ContentWatchStore } from './types';

/** Every row on the source the watch `id` is on: a source's state is written to them all. */
const onSourceOf = (id: string) =>
  sql<boolean>`(provider, scope_type, scope_key) = (SELECT provider, scope_type, scope_key FROM content_watches WHERE id = ${id})`;

/**
 * The source a queued job belongs to, spelled as migration 267's
 * idx_embedding_jobs_pending_scope spells it: Postgres uses the index only
 * for the same expression. A drive's job names its source at the top of
 * the payload, Jira's and Confluence's under `metadata`.
 */
const QUEUED_SCOPE = sql<string | null>`COALESCE(
  payload ->> 'scopeKey',
  CASE payload ->> 'provider'
    WHEN 'jira' THEN payload #>> '{metadata,projectKey}'
    WHEN 'confluence' THEN payload #>> '{metadata,spaceId}'
  END
)`;

export function postgresContentWatches(db: () => Kysely<DB>): ContentWatchStore {
  return {
    async listForSubject(subject) {
      const rows = await db()
        .selectFrom('content_watches')
        .selectAll()
        .where('subject', '=', subject)
        .orderBy('scope_key', 'asc')
        .orderBy('provider')
        .orderBy('id')
        .execute();
      return rows.map(contentWatchFromRow);
    },
    async findForSubject(subject, provider, scopeKey) {
      const row = await db()
        .selectFrom('content_watches')
        .selectAll()
        .where('subject', '=', subject)
        .where('provider', '=', provider)
        .where('scope_key', '=', scopeKey)
        .orderBy('created_at')
        .orderBy('id')
        .executeTakeFirst();
      return row ? contentWatchFromRow(row) : null;
    },
    async resetForRebuild(id) {
      const result = await db()
        .updateTable('content_watches')
        .set({ ...REBUILD_RESET, updated_at: sql<Date>`NOW()` })
        .where(onSourceOf(id))
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0);
    },
    async watch(owner, { provider, scopeType, scopeKey, scopeLabel, driveType }) {
      const existing = await db()
        .selectFrom('content_watches')
        .select(['id', 'enabled'])
        .where('provider', '=', provider)
        .where('subject', '=', owner.subject)
        .where('scope_type', '=', scopeType)
        .where('scope_key', '=', scopeKey)
        .executeTakeFirst();

      if (existing) {
        await db()
          .updateTable('content_watches')
          .set({
            enabled: true,
            scope_label: scopeLabel,
            ...(driveType === undefined ? {} : { drive_type: driveType }),
            account_id: owner.accountId,
            reader_failed_at: null,
            updated_at: sql<Date>`NOW()`,
          })
          .where('id', '=', existing.id)
          .execute();
        return { created: !existing.enabled };
      }

      const sibling = await db()
        .selectFrom('content_watches')
        .select([
          'cursor',
          'last_synced_at',
          'last_run_items',
          'total_items',
          'sync_status',
          'last_error',
        ])
        .where('provider', '=', provider)
        .where('scope_type', '=', scopeType)
        .where('scope_key', '=', scopeKey)
        .orderBy('updated_at', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();

      await db()
        .insertInto('content_watches')
        .values({
          id: globalThis.crypto.randomUUID(),
          provider,
          account_id: owner.accountId,
          subject: owner.subject,
          scope_type: scopeType,
          scope_key: scopeKey,
          scope_label: scopeLabel,
          drive_type: driveType ?? null,
          // The source's state, as its other rows have it.
          ...(sibling ?? {}),
        })
        .execute();
      return { created: true };
    },
    async disable(subject, { provider, scopeType, scopeKey }) {
      const result = await db()
        .updateTable('content_watches')
        .set({ enabled: false, sync_status: 'idle', updated_at: sql<Date>`NOW()` })
        .where('provider', '=', provider)
        .where('subject', '=', subject)
        .where('scope_type', '=', scopeType)
        .where('scope_key', '=', scopeKey)
        .where('enabled', '=', true)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0);
    },
    async remove(subject, { provider, scopeType, scopeKey }) {
      // The scope's rows are locked first, so of two people removing at
      // once the second waits and counts after the first has gone: they
      // cannot both be told somebody else is left.
      return db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .selectFrom('content_watches')
            .select('id')
            .where('provider', '=', provider)
            .where('scope_type', '=', scopeType)
            .where('scope_key', '=', scopeKey)
            .forUpdate()
            .execute();
          const deleted = await trx
            .deleteFrom('content_watches')
            .where('provider', '=', provider)
            .where('subject', '=', subject)
            .where('scope_type', '=', scopeType)
            .where('scope_key', '=', scopeKey)
            .executeTakeFirst();
          const left = await trx
            .selectFrom('content_watches')
            .select(sql<string>`count(*)`.as('n'))
            .where('provider', '=', provider)
            .where('scope_type', '=', scopeType)
            .where('scope_key', '=', scopeKey)
            .executeTakeFirstOrThrow();
          return { removed: Number(deleted.numDeletedRows ?? 0), left: Number(left.n) };
        });
    },
    async list(subject, provider) {
      const rows = await db()
        .selectFrom('content_watches')
        .selectAll()
        .where('provider', '=', provider)
        .where('subject', '=', subject)
        .orderBy('scope_key', 'asc')
        .orderBy('scope_type', 'asc')
        .orderBy('id', 'asc')
        .execute();
      return rows.map(contentWatchFromRow);
    },
    async objectCounts(provider, scopeKeys) {
      if (scopeKeys.length === 0) return { indexed: [], queued: [] };
      const keys = [...new Set(scopeKeys)];
      // Kept to the sources asked about, and answered from the index
      // alone (idx_knowledge_chunks_scope holds ref_id): the list of one
      // person's sources never reads the rest of the organization's.
      const indexed = await db()
        .selectFrom('knowledge_chunks')
        .select([
          'scope_key as scope',
          sql<string>`count(DISTINCT split_part(ref_id, '#', 1))`.as('objects'),
        ])
        .where('provider', '=', provider)
        .where('scope_key', 'in', keys)
        .groupBy('scope_key')
        .orderBy('scope_key')
        .execute();
      // One count per source, each from idx_embedding_jobs_pending_scope.
      // Grouping pending jobs by their scope instead would read every
      // matching job's payload, content and all, to find it.
      const queued = await sql<{ scope: string; objects: string }>`
        SELECT asked.scope, pending.objects
        FROM unnest(${keys}::text[]) AS asked(scope)
        CROSS JOIN LATERAL (
          SELECT count(*) AS objects
          FROM embedding_jobs
          WHERE status = 'pending'
            AND payload ->> 'provider' = ${provider}
            AND ${QUEUED_SCOPE} = asked.scope
        ) AS pending
        WHERE pending.objects > 0
        ORDER BY asked.scope
      `.execute(db());
      const counts = (rows: { scope: string | null; objects: string }[]) =>
        rows.map((row) => ({ scope: row.scope, objects: Number(row.objects) }));
      return { indexed: counts(indexed), queued: counts(queued.rows) };
    },
    async getSyncState(id) {
      const row = await db()
        .selectFrom('content_watches')
        .select([
          'cursor',
          'sync_status',
          'last_synced_at',
          'last_run_items',
          'total_items',
          'last_error',
        ])
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? contentWatchSyncStateFromRow(row) : null;
    },
    async recordRound(id, round) {
      await db()
        .updateTable('content_watches')
        .set({
          cursor: round.cursor,
          last_synced_at: sql<Date>`NOW()`,
          last_run_items: round.items,
          total_items: sql<number>`total_items + ${round.items}`,
          sync_status: round.syncStatus,
          last_error: null,
          // The row that read is a working reader again; the others keep theirs.
          reader_failed_at: sql<Date | null>`CASE WHEN id = ${id} THEN NULL ELSE reader_failed_at END`,
          updated_at: sql<Date>`NOW()`,
        })
        .where(onSourceOf(id))
        .execute();
    },
    async restartCursor(id) {
      await db()
        .updateTable('content_watches')
        .set({ cursor: null, sync_status: 'syncing', updated_at: sql<Date>`NOW()` })
        .where(onSourceOf(id))
        .execute();
    },
    async listDue(dueBefore, limit) {
      // A source's last read is on each of its rows; the newest stands for
      // it, so a row added since does not make the source look unread.
      const synced = sql<Date | null>`max(last_synced_at)`;
      const sources = await db()
        .selectFrom('content_watches')
        .select(['provider', 'scope_type', 'scope_key', synced.as('synced')])
        .groupBy(['provider', 'scope_type', 'scope_key'])
        .having(sql<boolean>`bool_or(enabled)`)
        .having(sql<boolean>`${synced} IS NULL OR ${synced} < ${dueBefore}`)
        // Never-synced sources (NULL) come first: one just added should
        // start indexing without waiting out a full interval.
        .orderBy(sql`synced ASC NULLS FIRST`)
        .orderBy('provider')
        .orderBy('scope_type')
        .orderBy('scope_key')
        .limit(limit)
        .execute();
      if (sources.length === 0) return [];

      const readers = await db()
        .selectFrom('content_watches')
        .select([
          'id',
          'account_id',
          'provider',
          'scope_type',
          'scope_key',
          'scope_label',
          'cursor',
        ])
        .where('enabled', '=', true)
        .where((eb) =>
          eb.or(
            sources.map((source) =>
              eb.and([
                eb('provider', '=', source.provider),
                eb('scope_type', '=', source.scope_type),
                eb('scope_key', '=', source.scope_key),
              ])
            )
          )
        )
        .orderBy('reader_failed_at', (ob) => ob.asc().nullsFirst())
        .orderBy('created_at')
        .orderBy('id')
        .execute();

      return sources.map((source): ContentSourceDue => {
        const rows = readers.filter(
          (row) =>
            row.provider === source.provider &&
            row.scope_type === source.scope_type &&
            row.scope_key === source.scope_key
        );
        return {
          provider: source.provider,
          scopeType: source.scope_type,
          scopeKey: source.scope_key,
          scopeLabel: rows[0]?.scope_label ?? null,
          cursor: rows[0]?.cursor ?? null,
          lastSyncedAt: source.synced ? new Date(source.synced) : null,
          readers: rows.map((row) => ({ id: row.id, accountId: row.account_id })),
        };
      });
    },
    async recordReaderFailure(id) {
      await db()
        .updateTable('content_watches')
        .set({ reader_failed_at: sql<Date>`NOW()`, updated_at: sql<Date>`NOW()` })
        .where('id', '=', id)
        .execute();
    },
    async recordSyncFailure(id, message) {
      await db()
        .updateTable('content_watches')
        .set({
          sync_status: 'error',
          last_error: message,
          last_synced_at: sql<Date>`NOW()`,
          updated_at: sql<Date>`NOW()`,
        })
        .where(onSourceOf(id))
        .execute();
    },
  };
}
