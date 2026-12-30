/**
 * Content watches (content_watches): one row for each person who has a
 * source (a Jira project, a Confluence space, a SharePoint library).
 *
 * A source is read once a round, with the connection of one of the people
 * who have it, so its cursor, tallies and status are the source's: every
 * write of them goes to each row on the source, whichever row it is named
 * by. What is a person's own is having the source, whether they stopped
 * it, the account their connection reads with, and when that connection
 * last failed to read.
 */
export interface ContentWatchRecord {
  id: string;
  provider: string;
  scopeType: string;
  scopeKey: string;
  scopeLabel: string | null;
  /** Graph's kind of drive (`personal` or `business` for a OneDrive); null where none was recorded. */
  driveType: string | null;
  accountId: string;
  enabled: boolean;
  lastSyncedAt: Date | null;
  lastRunItems: number;
  totalItems: number;
  syncStatus: string;
  lastError: string | null;
}

export interface ContentWatchStore {
  /** One person's watches, by scope key (ties by provider, then id). */
  listForSubject(subject: string): Promise<ContentWatchRecord[]>;
  /** One of this person's watches, by provider and scope key (the oldest when several). */
  findForSubject(
    subject: string,
    provider: string,
    scopeKey: string
  ): Promise<ContentWatchRecord | null>;
  /**
   * Start the watch's source over, on every row it has: cursor and
   * tallies cleared, never synced (so the next sweep takes it at once),
   * status 'syncing', error cleared. Returns how many rows changed.
   */
  resetForRebuild(id: string): Promise<number>;
  /**
   * Create or re-enable the owner's watch on a scope. An existing one is
   * re-enabled and rebound to `owner.accountId` with the new label, its
   * connection counted as working again; `created` is whether it had been
   * off. A new one takes the source's state (cursor, tallies, status) from
   * the most recently updated watch on the scope, anyone's, so the source
   * is not read again; `created` is true. A `driveType` is recorded when
   * given; without one an existing watch keeps its own.
   */
  watch(
    owner: ContentWatchOwner,
    scope: {
      provider: string;
      scopeType: string;
      scopeKey: string;
      scopeLabel: string | null;
      driveType?: string | null;
    }
  ): Promise<{ created: boolean }>;
  /** Pause the subject's enabled watch on a scope; returns how many rows changed (0 or 1). */
  disable(
    subject: string,
    scope: { provider: string; scopeType: string; scopeKey: string }
  ): Promise<number>;
  /**
   * Take the subject's watch on a scope away altogether, enabled or not.
   * `removed` is how many rows went (0 or 1); `left` is how many watches
   * anyone still has on that scope, so the caller knows when the last one
   * went.
   */
  remove(
    subject: string,
    scope: { provider: string; scopeType: string; scopeKey: string }
  ): Promise<{ removed: number; left: number }>;
  /** The subject's watches on one provider, by scope key then scope type. */
  list(subject: string, provider: string): Promise<ContentWatchRecord[]>;
  /**
   * For the named sources of one provider, by scope key ascending:
   * distinct objects in the index (`ref_id` up to its `#` chunk suffix),
   * and pending embedding jobs: a drive's job names its source as
   * `scopeKey` at the top of its payload, Jira's and Confluence's as
   * `metadata.projectKey` and `metadata.spaceId`. A source with nothing
   * has no row; with no scope keys there is nothing to ask.
   */
  objectCounts(
    provider: string,
    scopeKeys: readonly string[]
  ): Promise<{ indexed: ContentWatchScopeCount[]; queued: ContentWatchScopeCount[] }>;
  /** One watch's poller state — its cursor and tallies — by id, or null. */
  getSyncState(id: string): Promise<ContentWatchSyncState | null>;
  /**
   * A round finished, read with this watch's connection. On every row of
   * its source: the new cursor, `items` as this run's count and added to
   * the running total, the status, any failure cleared, synced now. The
   * watch itself is counted as a working reader again.
   */
  recordRound(
    id: string,
    round: { cursor: string | null; items: number; syncStatus: string }
  ): Promise<void>;
  /** Drop the source's cursor so the next round enumerates from scratch; status 'syncing'. */
  restartCursor(id: string): Promise<void>;
  /**
   * Sources due a read: ones somebody has switched on, never synced or
   * last synced before `dueBefore`: never-synced first, then the stalest
   * (ties by provider, scope type, scope key), at most `limit`. Each with
   * the watches that may read it: the switched-on ones, those whose
   * connection has not failed first, then the longest since it failed
   * (ties by when added, then id).
   */
  listDue(dueBefore: Date, limit: number): Promise<ContentSourceDue[]>;
  /** This watch's connection could not read its source just now; that row only. */
  recordReaderFailure(id: string): Promise<void>;
  /**
   * No connection could read the watch's source this round. On every row
   * of the source: status `error` with the message as given, and synced
   * now all the same, so a broken source is retried on the normal cadence
   * rather than every pass.
   */
  recordSyncFailure(id: string, message: string): Promise<void>;
}

/** A watch's poller state, as the pollers keep it. */
export interface ContentWatchSyncState {
  cursor: string | null;
  syncStatus: string;
  lastSyncedAt: Date | null;
  lastRunItems: number;
  totalItems: number;
  lastError: string | null;
}

/** A watch's owner: the subject, and the provider account whose grant the worker polls with. */
export interface ContentWatchOwner {
  subject: string;
  accountId: string;
}

/** Objects counted per scope (the scope a metadata key names; null when a row has none). */
export interface ContentWatchScopeCount {
  scope: string | null;
  objects: number;
}

/** A source as the poller needs it: its scope, its cursor, and who may read it. */
export interface ContentSourceDue {
  provider: string;
  scopeType: string;
  scopeKey: string;
  scopeLabel: string | null;
  cursor: string | null;
  lastSyncedAt: Date | null;
  /** In the order to try them; never empty. */
  readers: ContentWatchReader[];
}

/** A watch whose connection may read its source: the row, and the account to read as. */
export interface ContentWatchReader {
  id: string;
  accountId: string;
}
