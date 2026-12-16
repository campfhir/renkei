/** invariant: JSON columns are parsed and not read by the store. */
export interface MailBulkJobRecord {
  id: string;
  subject: string;
  accountId: string;
  action: string;
  params: unknown;
  selection: unknown;
  status: string;
  total: number | null;
  succeeded: number;
  failed: number;
  failures: unknown;
  lastError: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface NewMailBulkJob {
  id: string;
  subject: string;
  accountId: string;
  action: string;
  params: Record<string, unknown>;
  selection: Record<string, unknown>;
}

/**
 * invariant: jobs are queued by the MCP tool and run by the mailjobs worker.
 *
 * vendor: job ids arrive from tool arguments, and Postgres refuses a malformed
 * one (22P02).
 */
export interface MailBulkJobStore {
  /** invariant: starts `queued`. */
  create(job: NewMailBulkJob): Promise<void>;
  /** invariant: for a job that could not be enqueued. */
  markFailed(id: string, error: string): Promise<void>;
  /** security: someone else's id reads as missing. */
  getOwned(id: string, subject: string): Promise<MailBulkJobRecord | null>;
  /** invariant: whoever owns it; this is the runner's read. */
  get(id: string): Promise<MailBulkJobRecord | null>;
  /** invariant: the job is `running`, started now. */
  markRunning(id: string): Promise<void>;
  /** invariant: `total` is how many messages the selection expanded to. */
  setTotal(id: string, total: number): Promise<void>;
  /** invariant: the running counts and the kept per-message failures, written as chunks settle. */
  recordProgress(
    id: string,
    progress: { succeeded: number; failed: number; failures: unknown[] }
  ): Promise<void>;
  /** invariant: finished now; `lastError` is written only when given. */
  finish(id: string, outcome: { status: string; lastError?: string }): Promise<void>;
  /**
   * invariant: every `running` job whose row has not moved for `minutes`
   * minutes, by the database's clock, fails with `error`, finished now.
   * Resolves to how many.
   */
  failStalled(minutes: number, error: string): Promise<number>;
  /**
   * invariant: finished means succeeded, partial or failed. Those created more
   * than `days` days ago go, oldest first (ties by id), up to `limit`. Resolves
   * to how many went.
   */
  pruneFinished(days: number, limit: number): Promise<number>;
}
