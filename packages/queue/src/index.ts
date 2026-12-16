/**
 * why: `contract.ts` defines what a queue is (leases, ack/nack, retry, ordering
 * keys, a dead-letter store). `postgres.ts` carries it on the tables of
 * migrations 013/030 and `memory.ts` on arrays for tests, so a future RabbitMQ
 * or Kafka adapter slots in beside them without touching a producer or
 * consumer.
 */

export type {
  ClaimedMessage,
  DeadLetter,
  DeadLetterStore,
  Disposition,
  Queue,
  QueueConsumer,
  QueueMessageInput,
  QueueProducer,
} from './contract';
export { failureDisposition, DEFAULT_RETRY_POLICY, type RetryPolicy } from './policy';
export {
  createPostgresQueue,
  webhookEventsQueue,
  embeddingJobsQueue,
  agentJobsQueue,
  batchJobsQueue,
  type PostgresQueueConfig,
} from './postgres';
export { InMemoryQueue, type MemoryMessage, type InMemoryQueueOptions } from './memory';
export {
  createSettledRetentionSweep,
  DEAD_LETTER_RETENTION_DAYS,
  SETTLED_RETENTION_DAYS,
  SETTLED_RETENTION_SWEEP_MS,
} from './retention';
