/**
 * invariant: knowledge_reindex_runs is what the web app asks for and reads
 * back. The embedding worker chains the batches and writes the progress;
 * nothing here touches an embedding.
 */
export interface KnowledgeReindexRunRecord {
  id: string;
  kind: string;
  status: string;
  processed: number;
  skipped: number;
  failed: number;
  lastError: string | null;
  /** invariant: where a resumed run picks up; null for a fresh one. */
  cursor: string | null;
  requestedBy: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface KnowledgeReindexRunStore {
  /** invariant: newest first (ties by id, descending), at most `limit`. */
  listRecent(limit: number): Promise<KnowledgeReindexRunRecord[]>;

  find(id: string, kind: string): Promise<KnowledgeReindexRunRecord | null>;
  /** invariant: active means queued or running; the oldest first, null when none. */
  findActive(kind: string): Promise<KnowledgeReindexRunRecord | null>;
  /** invariant: starts queued. */
  create(run: { id: string; kind: string; requestedBy: string }): Promise<void>;
  /** invariant: only an active run of this kind pauses; resolves to how many rows changed. */
  pause(id: string, kind: string): Promise<number>;
  /**
   * invariant: only a paused or failed run goes back to queued, its error and
   * finish cleared; resolves to how many rows changed.
   */
  resume(id: string): Promise<number>;
  /** invariant: fails the run whatever its status. */
  markFailed(id: string, error: string): Promise<void>;
  /** invariant: whatever its kind. */
  get(id: string): Promise<KnowledgeReindexRunRecord | null>;
  /** invariant: for when the first batch began; the run is `running`, started now. */
  markRunning(id: string): Promise<void>;
  /**
   * invariant: for when the chain stopped on an error; the run is `failed` with
   * it, finished now.
   */
  failRun(id: string, error: string): Promise<void>;
  /**
   * invariant: the tallies are added to the run's, the cursor is replaced, and
   * with `done` the run is `done` and finished now.
   */
  recordProgress(
    id: string,
    progress: {
      processed: number;
      skipped: number;
      failed: number;
      cursor: string | null;
      done: boolean;
    }
  ): Promise<void>;
}
