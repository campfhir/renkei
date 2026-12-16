/**
 * why: Renkei's queues run on Postgres today (Decision #17: no new
 * infrastructure), but nothing in this file knows that. The contract is shaped
 * like the primitives every serious broker shares, so a RabbitMQ or Kafka
 * adapter could implement it without changing a producer or consumer.
 *
 * invariant: consumption is pull-based with a delivery lease. A claimed message
 * neither completed nor failed within the lease returns to the queue (Postgres:
 * stale `locked_at` reclaim; RabbitMQ: unacked redelivery; SQS: visibility
 * timeout).
 *
 * invariant: `complete` acknowledges and `fail` goes through the retry policy:
 * redelivery with backoff until the attempt budget is spent, then the
 * dead-letter store (RabbitMQ: DLX; Kafka: a DLQ topic).
 *
 * invariant: `attempts` counts the current delivery and is incremented at claim
 * time, so a consumer crash still consumes an attempt and a poison message
 * cannot loop forever.
 *
 * invariant: messages sharing an ordering key are delivered strictly in enqueue
 * order, one at a time, like a Kafka partition key or a RabbitMQ
 * consistent-hash routing key. Any number of worker instances may then compete
 * for messages (Postgres: FOR UPDATE SKIP LOCKED row locks) and ordering still
 * holds where it was asked for. Messages with no key have no ordering guarantee
 * beyond best-effort age priority.
 *
 * invariant: every queue has a dead-letter store. Dead messages move there,
 * which keeps the live queue's claim path small, and `requeue` is the supported
 * way to reprocess them after the underlying fault is fixed.
 */

import type { Json } from '@renkei/db';
import type { Result } from '@campfhir/safe-functions/types';

export interface QueueMessageInput {
  /**
   * invariant: the producing connector or subsystem ('webex', 'knowledge',
   * ...).
   */
  source: string;
  /** invariant: the message kind within the source's namespace. */
  type: string;
  payload: Record<string, unknown>;
  /**
   * invariant: messages sharing an ordering key are delivered one at a time,
   * oldest first, across all consumer instances of the queue. Omit (or null)
   * for messages with no ordering requirement.
   */
  orderingKey?: string | null;
  /**
   * invariant: skips this message when one of the same source, type and
   * ordering key is still waiting to be claimed. One already in flight does not
   * count, since it may have passed the change before it landed. Requires an
   * ordering key.
   *
   * why: for a message that is a bare "go look" (a change notification whose
   * handler runs a delta round that catches up on everything anyway), a second
   * copy behind an unclaimed first does the same work twice.
   */
  coalesce?: boolean;
}

/**
 * why: field names match the historical `events` row shape, so consumers
 * (worker handlers) need no translation whatever adapter delivers.
 */
export interface ClaimedMessage {
  id: string;
  source: string;
  type: string;
  payload: Json;
  /**
   * invariant: the attempt number of this delivery, already incremented by the
   * claim.
   */
  attempts: number;
}

export type Disposition = { status: 'retry'; delaySeconds: number } | { status: 'dead' };

export interface QueueProducer {
  enqueue(message: QueueMessageInput): Promise<Result<void, 'QUEUE_ERROR'>>;
}

/**
 * invariant: 'skipped' is still an ack, done and never redelivered, but records
 * that the handler decided there was nothing to do (no grant on file, a stale
 * notification, a feature off) rather than doing the work.
 *
 * why: without the distinction, "processed" on the admin's event monitor claims
 * work happened when it silently did not, the silent-success class this
 * codebase keeps relearning.
 */
export type CompletionOutcome = 'processed' | 'skipped';

/**
 * invariant: settling a message (complete, fail) applies only while this
 * consumer still holds its lease: the row is processing at the delivery's
 * `attempts`. A consumer whose lease expired, and whose message another
 * consumer reclaimed, settles nothing. Otherwise its late ack or nack would
 * unlock the newer delivery, and its ordering key, while that one still runs.
 */
export interface QueueConsumer {
  /**
   * invariant: the oldest deliverable message, or null when there is none. An
   * expired lease on a message that has used its attempt budget is
   * dead-lettered here rather than delivered again, so a consumer that keeps
   * dying on a message cannot hold its ordering key forever.
   */
  claim(): Promise<ClaimedMessage | null>;
  /** invariant: an ack. The message is done and will never be delivered again. */
  complete(message: ClaimedMessage, outcome?: CompletionOutcome): Promise<void>;
  /**
   * invariant: a nack. The message is retried per policy, or moved to the
   * dead-letter store.
   */
  fail(message: ClaimedMessage, error: string): Promise<Disposition>;
  /**
   * invariant: renews the lease on a message this consumer is still working, so
   * a slow but alive handler is not taken for a dead one and reclaimed while it
   * runs. False when the lease is already lost.
   */
  extend(message: ClaimedMessage): Promise<boolean>;
  /**
   * invariant: hands the message back untouched: pending again, deliverable at
   * once, and this delivery not counted against its attempt budget. A message
   * this consumer no longer holds (its lease expired and another took it) is
   * left alone.
   *
   * why: for a consumer that is stopping mid-message on purpose (a worker
   * shutting down at a checkpoint), where neither ack nor nack is true. The
   * work is neither done nor failed, and the next consumer carries on.
   */
  release(message: ClaimedMessage): Promise<void>;
}

export interface DeadLetter {
  id: string;
  source: string;
  type: string;
  payload: Json;
  orderingKey: string | null;
  /** invariant: deliveries consumed before dead-lettering. */
  attempts: number;
  lastError: string | null;
  deadAt: Date;
}

export interface DeadLetterStore {
  list(options?: { limit?: number }): Promise<Result<DeadLetter[], 'QUEUE_ERROR'>>;
  /**
   * invariant: requeued messages get a fresh attempt budget; this is the
   * reprocessing path once the underlying fault is fixed. The count is how many
   * actually moved: unknown ids are skipped, not errors.
   */
  requeue(ids: readonly string[]): Promise<Result<number, 'QUEUE_ERROR'>>;
  /** invariant: permanent. The count is how many were dropped. */
  purge(ids: readonly string[]): Promise<Result<number, 'QUEUE_ERROR'>>;
}

/**
 * why: a rebuild is two halves. Deleting what was indexed is one; the other is
 * deleting the not-yet-processed messages that would rebuild it, because a
 * queue does not know its payload went stale. Re-indexing a Jira project once
 * purged its chunks, and the backlog then rewrote every one of them from
 * content built by the previous release. The purge looked like it had done
 * nothing.
 *
 * invariant: only pending messages are eligible. A claimed message is being
 * worked by someone right now, and pulling it out from under them is a much
 * worse problem than one stale row.
 */
export interface QueuePurger {
  /**
   * invariant: a message matches when its payload equals every entry in
   * `match`, compared as JSON text at the given path. The count is how many
   * went.
   */
  discardPending(
    type: string,
    match: readonly { path: readonly string[]; value: string }[]
  ): Promise<Result<number, 'QUEUE_ERROR'>>;
}

export interface Queue {
  producer: QueueProducer;
  consumer: QueueConsumer;
  deadLetters: DeadLetterStore;
  purger: QueuePurger;
}
