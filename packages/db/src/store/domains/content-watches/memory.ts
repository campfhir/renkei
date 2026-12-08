import { orderBy } from '../../memory/order';
import { REBUILD_RESET, contentWatchFromRow, contentWatchSyncStateFromRow } from './record';
import type { ContentSourceDue, ContentWatchStore, ContentWatchScopeCount } from './types';
import type { MemoryTables } from '../../memory/tables';
import { metadataText } from '../knowledge-chunks/metadata-filter';

function sortedCounts(counts: Map<string | null, number>): ContentWatchScopeCount[] {
  return orderBy(
    [...counts.entries()].map(([scope, objects]) => ({ scope, objects })),
    [(row) => row.scope]
  );
}

interface Scope {
  provider: string;
  scope_type: string;
  scope_key: string;
}

const sameScope = (a: Scope) => (b: Scope) =>
  a.provider === b.provider && a.scope_type === b.scope_type && a.scope_key === b.scope_key;

export function memoryContentWatches(tables: MemoryTables): ContentWatchStore {
  /** Every row on the source the watch `id` is on: a source's state is written to them all. */
  const onSourceOf = (id: string): ((row: Scope) => boolean) => {
    const watch = tables.first('content_watches', (r) => r.id === id);
    return watch ? sameScope(watch) : () => false;
  };

  return {
    async listForSubject(subject) {
      const rows = tables.select('content_watches', (r) => r.subject === subject);
      return orderBy(rows, [(r) => r.scope_key], [(r) => r.provider], [(r) => r.id]).map(
        contentWatchFromRow
      );
    },
    async findForSubject(subject, provider, scopeKey) {
      const rows = tables.select(
        'content_watches',
        (r) => r.subject === subject && r.provider === provider && r.scope_key === scopeKey
      );
      const row = orderBy(rows, [(r) => r.created_at], [(r) => r.id])[0];
      return row ? contentWatchFromRow(row) : null;
    },
    async resetForRebuild(id) {
      return tables.update('content_watches', onSourceOf(id), {
        ...REBUILD_RESET,
        updated_at: new Date(),
      }).length;
    },
    async watch(owner, { provider, scopeType, scopeKey, scopeLabel }) {
      const onScope = (r: { provider: string; scope_type: string; scope_key: string }) =>
        r.provider === provider && r.scope_type === scopeType && r.scope_key === scopeKey;
      const existing = tables.first(
        'content_watches',
        (r) => onScope(r) && r.subject === owner.subject
      );
      if (existing) {
        tables.update('content_watches', (r) => r.id === existing.id, {
          enabled: true,
          scope_label: scopeLabel,
          account_id: owner.accountId,
          reader_failed_at: null,
          updated_at: new Date(),
        });
        return { created: !existing.enabled };
      }
      const [sibling] = orderBy(
        tables.select('content_watches', onScope),
        [(r) => r.updated_at, 'desc'],
        [(r) => r.id, 'desc']
      );
      tables.insert('content_watches', {
        id: globalThis.crypto.randomUUID(),
        provider,
        account_id: owner.accountId,
        subject: owner.subject,
        scope_type: scopeType,
        scope_key: scopeKey,
        scope_label: scopeLabel,
        enabled: true,
        reader_failed_at: null,
        // The source's state, as its other rows have it.
        cursor: sibling?.cursor ?? null,
        sync_status: sibling?.sync_status ?? 'idle',
        last_error: sibling?.last_error ?? null,
        last_synced_at: sibling?.last_synced_at ?? null,
        last_run_items: sibling?.last_run_items ?? 0,
        total_items: sibling?.total_items ?? 0,
        created_at: new Date(),
        updated_at: new Date(),
      });
      return { created: true };
    },
    async disable(subject, { provider, scopeType, scopeKey }) {
      return tables.update(
        'content_watches',
        (r) =>
          r.provider === provider &&
          r.subject === subject &&
          r.scope_type === scopeType &&
          r.scope_key === scopeKey &&
          r.enabled,
        { enabled: false, sync_status: 'idle', updated_at: new Date() }
      ).length;
    },
    async remove(subject, { provider, scopeType, scopeKey }) {
      const onScope = (r: { provider: string; scope_type: string; scope_key: string }) =>
        r.provider === provider && r.scope_type === scopeType && r.scope_key === scopeKey;
      const removed = tables.delete(
        'content_watches',
        (r) => onScope(r) && r.subject === subject
      ).length;
      return { removed, left: tables.select('content_watches', onScope).length };
    },
    async list(subject, provider) {
      return orderBy(
        tables.select('content_watches', (r) => r.provider === provider && r.subject === subject),
        [(r) => r.scope_key],
        [(r) => r.scope_type],
        [(r) => r.id]
      ).map(contentWatchFromRow);
    },
    async objectCounts(provider, metadataKey) {
      const objects = new Map<string | null, Set<string>>();
      for (const row of tables.select('knowledge_chunks', (r) => r.provider === provider)) {
        const scope = metadataText(row.metadata, metadataKey);
        const set = objects.get(scope) ?? new Set<string>();
        set.add(row.ref_id.split('#')[0]);
        objects.set(scope, set);
      }
      const indexed = new Map<string | null, number>();
      for (const [scope, set] of objects) indexed.set(scope, set.size);

      const queued = new Map<string | null, number>();
      for (const job of tables.select('embedding_jobs', (r) => r.status === 'pending')) {
        if (metadataText(job.payload, 'provider') !== provider) continue;
        const metadata =
          typeof job.payload === 'object' && job.payload !== null && !Array.isArray(job.payload)
            ? Reflect.get(job.payload, 'metadata')
            : null;
        const scope = metadataText(metadata, metadataKey);
        queued.set(scope, (queued.get(scope) ?? 0) + 1);
      }
      return { indexed: sortedCounts(indexed), queued: sortedCounts(queued) };
    },
    async getSyncState(id) {
      const key = id;
      const row = tables.first('content_watches', (r) => r.id === key);
      return row ? contentWatchSyncStateFromRow(row) : null;
    },
    async recordRound(id, round) {
      const now = new Date();
      tables.update('content_watches', onSourceOf(id), (r) => ({
        cursor: round.cursor,
        last_synced_at: now,
        last_run_items: round.items,
        total_items: r.total_items + round.items,
        sync_status: round.syncStatus,
        last_error: null,
        // The row that read is a working reader again; the others keep theirs.
        reader_failed_at: r.id === id ? null : r.reader_failed_at,
        updated_at: now,
      }));
    },
    async restartCursor(id) {
      tables.update('content_watches', onSourceOf(id), {
        cursor: null,
        sync_status: 'syncing',
        updated_at: new Date(),
      });
    },
    async listDue(dueBefore, limit) {
      const cutoff = dueBefore.getTime();
      const sources = new Map<string, ContentSourceDue & { on: boolean }>();
      const rows = orderBy(
        tables.select('content_watches', () => true),
        // Readers in the order to try them: a connection that has not failed first.
        [(r) => (r.reader_failed_at === null ? 0 : 1)],
        [(r) => r.reader_failed_at],
        [(r) => r.created_at],
        [(r) => r.id]
      );
      for (const row of rows) {
        const key = JSON.stringify([row.provider, row.scope_type, row.scope_key]);
        const source = sources.get(key) ?? {
          provider: row.provider,
          scopeType: row.scope_type,
          scopeKey: row.scope_key,
          scopeLabel: null,
          cursor: null,
          lastSyncedAt: null,
          readers: [],
          on: false,
        };
        sources.set(key, source);
        // A source's last read is on each of its rows; the newest stands for it.
        if (
          row.last_synced_at !== null &&
          (source.lastSyncedAt === null || row.last_synced_at > source.lastSyncedAt)
        ) {
          source.lastSyncedAt = new Date(row.last_synced_at);
        }
        if (!row.enabled) continue;
        if (!source.on) {
          source.scopeLabel = row.scope_label;
          source.cursor = row.cursor;
          source.on = true;
        }
        source.readers.push({ id: row.id, accountId: row.account_id });
      }
      const due = [...sources.values()].filter(
        (source) =>
          source.on && (source.lastSyncedAt === null || source.lastSyncedAt.getTime() < cutoff)
      );
      return orderBy(
        due,
        // NULLS FIRST: a never-synced source sorts before every synced one.
        [(source) => (source.lastSyncedAt === null ? 0 : 1)],
        [(source) => source.lastSyncedAt],
        [(source) => source.provider],
        [(source) => source.scopeType],
        [(source) => source.scopeKey]
      )
        .slice(0, limit)
        .map(({ on: _on, ...source }) => source);
    },
    async recordReaderFailure(id) {
      const now = new Date();
      tables.update('content_watches', (r) => r.id === id, {
        reader_failed_at: now,
        updated_at: now,
      });
    },
    async recordSyncFailure(id, message) {
      const now = new Date();
      tables.update('content_watches', onSourceOf(id), {
        sync_status: 'error',
        last_error: message,
        last_synced_at: now,
        updated_at: now,
      });
    },
  };
}
