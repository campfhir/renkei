/**
 * invariant: one row for each person who has a source (a Jira project, a
 * Confluence space, a SharePoint library). A source is read once a round,
 * with the connection of one of the people who have it, so its cursor,
 * tallies and status are the source's: every write of them goes to each row
 * on the source, whichever row it is named by. What is a person's own is
 * having the source, whether they stopped it, the account their connection
 * reads with, and when that connection last failed to read.
 */
export interface ContentWatchRecord {
  id: string;
  provider: string;
  scopeType: string;
  scopeKey: string;
  scopeLabel: string | null;
  accountId: string;
  enabled: boolean;
  lastSyncedAt: Date | null;
  lastRunItems: number;
  totalItems: number;
  syncStatus: string;
  lastError: string | null;
}

export interface ContentWatchStore {
  /** invariant: by scope key (ties by provider, then id). */
  listForSubject(subject: string): Promise<ContentWatchRecord[]>;
  /** invariant: the oldest when several. */
  findForSubject(
    subject: string,
    provider: string,
    scopeKey: string
  ): Promise<ContentWatchRecord | null>;
  /**
   * invariant: resets every row of the watch's source: cursor and tallies
   * cleared, never synced (so the next sweep takes it at once), status
   * 'syncing', error cleared. Returns how many rows changed.
   */
  resetForRebuild(id: string): Promise<number>;
  /**
   * invariant: an existing watch is re-enabled and rebound to
   * `owner.accountId` with the new label, its connection counted as working
   * again; `created` is whether it had been off. A new one takes the source's
   * state (cursor, tallies, status) from the most recently updated watch on
   * the scope, anyone's, so the source is not read again; `created` is true.
   */
  watch(
    owner: ContentWatchOwner,
    scope: { provider: string; scopeType: string; scopeKey: string; scopeLabel: string | null }
  ): Promise<{ created: boolean }>;
  /** invariant: only an enabled watch; returns how many rows changed (0 or 1). */
  disable(
    subject: string,
    scope: { provider: string; scopeType: string; scopeKey: string }
  ): Promise<number>;
  /**
   * invariant: enabled or not. `removed` is how many rows went (0 or 1);
   * `left` is how many watches anyone still has on that scope, so the caller
   * knows when the last one went.
   */
  remove(
    subject: string,
    scope: { provider: string; scopeType: string; scopeKey: string }
  ): Promise<{ removed: number; left: number }>;
  /** invariant: by scope key then scope type. */
  list(subject: string, provider: string): Promise<ContentWatchRecord[]>;
  /**
   * invariant: by scope (`metadata ->> metadataKey`), ascending, nulls last.
   * Objects are the distinct ones in the index (`ref_id` up to its `#` chunk
   * suffix); pending embedding jobs are found by the job payload's `provider`
   * and `metadata`.
   */
  objectCounts(
    provider: string,
    metadataKey: string
  ): Promise<{ indexed: ContentWatchScopeCount[]; queued: ContentWatchScopeCount[] }>;

  getSyncState(id: string): Promise<ContentWatchSyncState | null>;
  /**
   * invariant: written to every row of the watch's source: the new cursor,
   * `items` as this run's count and added to the running total, the status,
   * any failure cleared, synced now. The watch itself is counted as a working
   * reader again.
   */
  recordRound(
    id: string,
    round: { cursor: string | null; items: number; syncStatus: string }
  ): Promise<void>;
  /** invariant: the next round enumerates from scratch; status 'syncing'. */
  restartCursor(id: string): Promise<void>;
  /**
   * invariant: a source is due when somebody has it switched on and it was
   * never synced or last synced before `dueBefore`: never-synced first, then
   * the stalest (ties by provider, scope type, scope key), at most `limit`.
   * Its readers are the switched-on watches, those whose connection has not
   * failed first, then the longest since it failed (ties by when added, then
   * id).
   */
  listDue(dueBefore: Date, limit: number): Promise<ContentSourceDue[]>;
  /** invariant: marks that row only. */
  recordReaderFailure(id: string): Promise<void>;
  /**
   * invariant: written to every row of the source: status `error` with the
   * message as given.
   *
   * why: synced now all the same, so a broken source is retried on the normal
   * cadence rather than every pass.
   */
  recordSyncFailure(id: string, message: string): Promise<void>;
}

export interface ContentWatchSyncState {
  cursor: string | null;
  syncStatus: string;
  lastSyncedAt: Date | null;
  lastRunItems: number;
  totalItems: number;
  lastError: string | null;
}

/** invariant: `accountId` is the provider account whose grant the worker polls with. */
export interface ContentWatchOwner {
  subject: string;
  accountId: string;
}

/** invariant: the scope is the one a metadata key names; null when a row has none. */
export interface ContentWatchScopeCount {
  scope: string | null;
  objects: number;
}

export interface ContentSourceDue {
  provider: string;
  scopeType: string;
  scopeKey: string;
  scopeLabel: string | null;
  cursor: string | null;
  lastSyncedAt: Date | null;
  /** invariant: in the order to try them; never empty. */
  readers: ContentWatchReader[];
}

export interface ContentWatchReader {
  id: string;
  accountId: string;
}
