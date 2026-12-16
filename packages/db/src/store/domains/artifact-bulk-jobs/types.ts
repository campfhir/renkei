/** invariant: `error` is null when the act went through. */
export interface ArtifactBulkResult {
  id: string;
  /** invariant: what the file was called when it was acted on; null when it was not found. */
  filename: string | null;
  error: string | null;
}

export interface ArtifactBulkJobRecord {
  id: string;
  subject: string;
  /** invariant: 'delete' | 'ocr' | 'attach'. */
  action: string;
  spaceId: string | null;
  mode: string | null;
  artifactIds: string[];
  results: ArtifactBulkResult[];
  /** invariant: 'queued' | 'running' | 'done' | 'partial' | 'failed'. */
  status: string;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
  dismissedAt: Date | null;
}

export interface NewArtifactBulkJob {
  id: string;
  subject: string;
  action: string;
  spaceId: string | null;
  mode: string | null;
  artifactIds: readonly string[];
}

/**
 * invariant: the row (`artifact_bulk_jobs`, migration 178) is the queue. It is
 * run by apps/web/lib/chat/artifact-bulk-job.ts in the web process that took
 * the request, and by the sweep on every web process when that process went
 * away.
 *
 * vendor: ids are uuids, and Postgres refuses a malformed one (22P02), so
 * callers check first.
 */
export interface ArtifactBulkJobStore {
  /** invariant: a new job is `queued`, with nothing answered yet. */
  create(job: NewArtifactBulkJob): Promise<ArtifactBulkJobRecord>;
  /** invariant: not scoped to who asked for it; this is the job's own read. */
  get(id: string): Promise<ArtifactBulkJobRecord | null>;
  /**
   * invariant: only jobs not yet dismissed, newest first (ties by id,
   * descending), at most `limit`.
   */
  listShown(subject: string, limit: number): Promise<ArtifactBulkJobRecord[]>;
  /** invariant: only a queued job starts. False when it was not queued (another took it). */
  startQueued(id: string): Promise<boolean>;
  /**
   * invariant: takes over a `running` job untouched for longer than `staleMs`
   * (its process went away) by touching it now, so of two sweeps exactly one
   * wins. False otherwise.
   */
  reclaimStale(id: string, staleMs: number): Promise<boolean>;
  /**
   * invariant: this write is also the job's heartbeat. It is written, and the
   * job touched now, only while it is `running`. False otherwise.
   */
  recordResults(id: string, results: readonly ArtifactBulkResult[]): Promise<boolean>;
  /**
   * invariant: only a queued or running job ends; false otherwise. `lastError`
   * is written when given, and `dismiss` also dismisses it now.
   */
  finish(
    id: string,
    outcome: { status: string; lastError?: string; dismiss: boolean }
  ): Promise<boolean>;
  /** invariant: false when the job is not theirs, not finished, or already dismissed. */
  dismiss(id: string, subject: string): Promise<boolean>;
  /**
   * invariant: queued, or running untouched for longer than `staleMs`; least
   * recently touched first (ties by id), at most `limit`.
   */
  listRunnable(
    staleMs: number,
    limit: number
  ): Promise<{ id: string; status: 'queued' | 'running' }[]>;
}
