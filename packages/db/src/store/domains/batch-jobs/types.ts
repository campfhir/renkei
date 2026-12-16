/**
 * invariant: `config`, an item's `payload` and `result` come back as stored;
 * the callers (packages/batch-jobs-store) read their shape.
 */
export interface BatchJobRecord {
  id: string;
  subject: string;
  name: string;
  kind: string;
  config: unknown;
  status: string;
  total: number | null;
  succeeded: number;
  failed: number;
  skipped: number;
  lastError: string | null;
  scheduleId: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export interface BatchJobItemRecord {
  id: string;
  batchId: string;
  status: string;
  payload: unknown;
  result: unknown;
  error: string | null;
}

export interface NewBatchJob {
  /** invariant: generated when left out. */
  id?: string;
  subject: string;
  name: string;
  kind: string;
  config: unknown;
  scheduleId?: string | null;
}

export interface NewBatchJobItem {
  /** invariant: generated when left out. */
  id?: string;
  /** invariant: defaults to 'pending'. */
  status?: string;
  payload: unknown;
  result?: unknown;
}

/**
 * invariant: the status machine's rules (which counters make a batch complete,
 * and with which outcome) stay with the caller. Every transition here is a
 * single guarded UPDATE that resolves to the changed row, or undefined when
 * its guard matched nothing, so only the caller that actually made a
 * transition sees a row.
 */
export interface BatchJobStore {
  create(batch: NewBatchJob): Promise<BatchJobRecord>;
  get(batchId: string): Promise<BatchJobRecord | undefined>;
  /** invariant: newest first (ties by id). `limit` 0 or left out is no limit. */
  list(
    subject: string,
    options?: { limit?: number; status?: string; scheduleId?: string }
  ): Promise<BatchJobRecord[]>;
  /** invariant: 'queued' → 'discovering', stamping `startedAt`. */
  beginDiscovery(batchId: string): Promise<BatchJobRecord | undefined>;
  /** invariant: any non-terminal status → 'failed'. */
  fail(batchId: string, message: string): Promise<BatchJobRecord | undefined>;
  /**
   * invariant: any non-terminal status → 'succeeded' with nothing to run:
   * `total` becomes `skipped`, which is also added to the skipped counter.
   */
  completeEmpty(batchId: string, skipped: number): Promise<BatchJobRecord | undefined>;
  /** invariant: → 'running', unguarded. `skipped` is added to the counter, not set. */
  activate(batchId: string, total: number, skipped: number): Promise<BatchJobRecord | undefined>;
  /** invariant: one atomic UPDATE; resolves to the row as it now stands. */
  addCounts(
    batchId: string,
    counts: { succeeded: number; failed: number; skipped: number }
  ): Promise<BatchJobRecord | undefined>;
  /**
   * invariant: 'running' → `status`, stamping `finishedAt`; only the one
   * caller that flipped it gets the row.
   */
  finishRunning(batchId: string, status: string): Promise<BatchJobRecord | undefined>;

  insertItem(batchId: string, item: NewBatchJobItem): Promise<BatchJobItemRecord>;
  getItem(itemId: string): Promise<BatchJobItemRecord | undefined>;
  /** invariant: 'pending' → 'processing'. */
  claimItem(itemId: string): Promise<BatchJobItemRecord | undefined>;
  /** invariant: unguarded: written whatever the item held before. */
  setItemOutcome(
    itemId: string,
    outcome: { status: string; result: unknown; error: string | null }
  ): Promise<void>;
  /** invariant: oldest first (ties by id). `limit` 0 or left out is no limit. */
  listItems(
    batchId: string,
    options?: { status?: string; limit?: number }
  ): Promise<BatchJobItemRecord[]>;

  /** invariant: reads the processed-files ledger (batch_processed_files), by path (ties by id). */
  findProcessedByPath(
    shareId: string,
    paths: readonly string[]
  ): Promise<BatchProcessedFileRecord[]>;
  /** invariant: sorted. */
  findProcessedHashes(shareId: string, hashes: readonly string[]): Promise<string[]>;
  /**
   * invariant: one row per file, upserted on (share, hash): a known hash takes
   * the new path, size, modified time, batch and document key, and
   * `processedAt` moves to now.
   */
  recordProcessedFiles(
    shareId: string,
    batchId: string,
    files: readonly (BatchProcessedFileRecord & { documentKey?: string | null })[]
  ): Promise<void>;
}

export interface BatchProcessedFileRecord {
  contentHash: string;
  path: string;
  size: number;
  modifiedAt: Date | null;
}
