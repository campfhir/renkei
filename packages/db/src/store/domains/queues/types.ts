import type { Json } from '../../../db.types';

/**
 * vendor: Postgres claims with FOR UPDATE SKIP LOCKED, so any number of
 * consumer processes compete safely.
 */

export type QueueTable = 'events' | 'embedding_jobs' | 'agent_jobs' | 'batch_job_messages';

export interface QueueEnqueueInput {
  source: string;
  type: string;
  /** invariant: stored as jsonb. */
  payload: unknown;
  orderingKey: string | null;
  /**
   * invariant: the insert is skipped when a PENDING message with the same
   * source, type and ordering key already waits (a no-op without an ordering
   * key).
   */
  coalesce?: boolean;
}

export interface QueuePendingRecord {
  source: string;
  type: string;
  payload: unknown;
  orderingKey: string | null;
}

export interface QueueStore {
  /** invariant: the message is pending and due now. */
  enqueue(table: QueueTable, message: QueueEnqueueInput): Promise<void>;
  /**
   * invariant: only PENDING messages of `type` go. A message matches when, for
   * every entry, the value at `path`, as text (`payload #>> path`), equals
   * `value`. Returns how many went.
   *
   * why: an empty `match` is refused, since it would mean every message.
   */
  discardPending(
    table: QueueTable,
    type: string,
    match: readonly { path: readonly string[]; value: string }[]
  ): Promise<number>;
  /** invariant: oldest first (ties by id). */
  listPending(table: QueueTable): Promise<QueuePendingRecord[]>;
  /**
   * invariant: the queue half of a force-halt, in one step: the run's live
   * agent_jobs rows (pending or processing, `payload->>'runId'` = runId)
   * become skipped and unlocked, and its agent_jobs dead letters are dropped.
   * Returns how many of each.
   */
  discardAgentRunJobs(runId: string): Promise<{ skipped: number; deadLetters: number }>;

  /**
   * invariant: the claim leases the oldest deliverable message: status
   * processing, locked now, attempts + 1. Deliverable means due (pending with
   * run_after passed, or processing with a lease older than
   * `staleClaimMinutes`) and, for a keyed message, no older pending or
   * processing message sharing its ordering key. Oldest is created_at, then
   * id. Null when nothing is deliverable.
   *
   * why: with `maxAttempts`, an expired lease on a message already delivered
   * that many times is not handed out again: the claim first moves every such
   * row (of the claim's sources) to the dead letters, with LEASE_EXPIRED_ERROR
   * as its last error. A consumer that dies or hangs never calls fail, so
   * without this its message would be reclaimed on every lease forever and
   * hold its ordering key for good.
   */
  claim(table: QueueTable, options: QueueClaimOptions): Promise<QueueClaimedRecord | null>;
  /**
   * invariant: the status becomes `outcome`, unlocked; `clearPayload` blanks
   * the payload to {}. With `attempts`, only while it is still processing at
   * that count. True when the row was written.
   */
  complete(
    table: QueueTable,
    id: string,
    outcome: QueueCompletionOutcome,
    options?: { clearPayload?: boolean } & QueueLeaseGuard
  ): Promise<boolean>;
  /**
   * invariant: the message goes back pending, unlocked, due now, this delivery
   * uncounted, and only while it is still processing at `attempts`: one
   * another consumer has since reclaimed is left alone.
   */
  release(table: QueueTable, id: string, attempts: number): Promise<void>;
  /**
   * invariant: the lease is renewed only while the message is still processing
   * at `attempts`. False when the lease is no longer this delivery's (it
   * expired and another consumer reclaimed it, or the row was settled).
   */
  extendLease(table: QueueTable, id: string, attempts: number): Promise<boolean>;
  /**
   * invariant: the message goes back pending, unlocked, `error` recorded, due
   * in `delaySeconds`. With `attempts`, only while it is still processing at
   * that count. True when the row was written.
   */
  retry(
    table: QueueTable,
    id: string,
    error: string,
    delaySeconds: number,
    options?: QueueLeaseGuard
  ): Promise<boolean>;
  /**
   * invariant: the live row moves to the dead-letter table in one step
   * (created_at kept, `error` as its last error, dead now). With `attempts`,
   * only while it is still processing at that count. True when the row moved.
   */
  deadLetter(
    table: QueueTable,
    id: string,
    error: string,
    options?: QueueLeaseGuard
  ): Promise<boolean>;
  find(table: QueueTable, id: string): Promise<QueueMessageRecord | null>;
  /**
   * invariant: settled is `processed` or `skipped`. Up to `limit` created
   * before `before` go, oldest first (ties by id); returns how many went. The
   * live rows (pending, processing) are never touched, whatever their age.
   */
  pruneSettled(table: QueueTable, before: Date, limit: number): Promise<number>;
  /**
   * invariant: up to `limit` that died before `before` go, oldest death first
   * (ties by id); returns how many went.
   *
   * why: this is retention on the dead-letter store; an operator's requeue or
   * purge is by id.
   */
  pruneDeadLetters(table: QueueTable, before: Date, limit: number): Promise<number>;
  /** invariant: most recently dead first (ties by id, descending). */
  listDeadLetters(table: QueueTable, limit: number): Promise<QueueDeadLetterRecord[]>;
  /**
   * invariant: they come back pending, no attempts, due now. Unknown ids are
   * skipped. Returns how many moved.
   *
   * why: created_at is kept so they slot back into their ordering keys.
   */
  requeueDeadLetters(table: QueueTable, ids: readonly string[]): Promise<number>;
  /** invariant: returns how many went. */
  purgeDeadLetters(table: QueueTable, ids: readonly string[]): Promise<number>;
  /** invariant: live is pending or processing; the run is `payload->>'runId'`. */
  hasLiveAgentRunJob(runId: string): Promise<boolean>;
  /**
   * invariant: live is pending or processing, source `agents:{agentId}`: the
   * agent's runs and their action batches, oldest first (ties by id), at most
   * `limit`. The rows are content-free (ids, states, counts, the last error).
   */
  listAgentJobs(agentId: string, limit: number): Promise<AgentJobRecord[]>;
  /** invariant: most recently dead first (ties by id, descending). */
  listAgentDeadLetters(agentId: string, limit: number): Promise<AgentDeadLetterRecord[]>;
}

/** invariant: every live queue table has a dead-letter twin, `<table>_dead_letters`. */
export type QueueDeadLetterTable =
  | 'events_dead_letters'
  | 'embedding_jobs_dead_letters'
  | 'agent_jobs_dead_letters'
  | 'batch_job_messages_dead_letters';

/**
 * why: a consumer whose lease expired and was reclaimed by another must not
 * ack, retry or dead-letter the newer delivery out from under it, which would
 * unlock the row, and its ordering key, while that one still runs. So a settle
 * applies only while the row is still processing at the `attempts` its claim
 * returned.
 */
export interface QueueLeaseGuard {
  attempts?: number;
}

export const LEASE_EXPIRED_ERROR =
  'The consumer holding this message stopped responding: its lease expired on its last allowed delivery.';

export interface QueueClaimOptions {
  /**
   * invariant: a processing row locked longer ago than this is a dead
   * consumer's: claimable again.
   */
  staleClaimMinutes: number;
  /**
   * invariant: deliveries a message may have; absent means no limit. An
   * expired lease at this count is moved to the dead letters instead of being
   * claimed again (see claim).
   */
  maxAttempts?: number;
  /** invariant: empty or absent means every source. */
  sources?: readonly string[];
  /**
   * invariant: a source is picked uniformly at random among those with due
   * work, then its oldest deliverable message is taken; when that source has
   * nothing deliverable, the plain oldest-first claim runs.
   */
  fairAcrossSources?: boolean;
}

/** invariant: its attempts already count this delivery. */
export interface QueueClaimedRecord {
  id: string;
  source: string;
  type: string;
  payload: Json;
  attempts: number;
}

export interface QueueMessageRecord {
  id: string;
  source: string;
  type: string;
  payload: Json;
  orderingKey: string | null;
  status: string;
  attempts: number;
  runAfter: Date;
  lockedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

export interface QueueDeadLetterRecord {
  id: string;
  source: string;
  type: string;
  payload: Json;
  orderingKey: string | null;
  attempts: number;
  lastError: string | null;
  deadAt: Date;
}

export interface AgentJobRecord {
  id: string;
  type: string;
  /** invariant: `payload.runId`; null unless it is a run job. */
  runId: string | null;
  /** invariant: `payload.batchId`; null unless it is an actions job. */
  batchId: string | null;
  status: string;
  attempts: number;
  lockedAt: Date | null;
  runAfter: Date;
  lastError: string | null;
  createdAt: Date;
}

export interface AgentDeadLetterRecord {
  id: string;
  type: string;
  runId: string | null;
  batchId: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  deadAt: Date;
}

/** invariant: both are terminal. */
export type QueueCompletionOutcome = 'processed' | 'skipped';
