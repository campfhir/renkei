/**
 * why: its own process, as the embeddings worker is. Batch-job item work
 * (OCR calls, and whatever future kinds add) is slow, external, per-item
 * network I/O, and must never sit in front of the interactive worker's
 * webhook replies.
 *
 * invariant: this process can be scaled horizontally. Claims are
 * row-locked, and each batch's own source lane (`batch:{batchJobId}`)
 * keeps one huge batch from starving a smaller concurrent one without
 * serializing the huge batch's own items against each other.
 */

import { closeDataStore } from '@renkei/db';
import { schedulePeriodicSweep } from '@renkei/worker-loop';
import { batchJobQueue } from './queue';
import { handlerFor, registerHandler } from './handlers';
import { createEventLoop } from './loop';
import { createBatchDiscoverHandler, createBatchItemHandler } from './handlers/batch-jobs';
import { BATCH_JOB_SOURCE } from './batch-jobs/enqueue';
import { createBatchScheduleSweep } from './batch-jobs/schedule-sweep';
import './batch-jobs/register-kinds';
import { logger, attachPersistentLogging } from './logger';

// why: the same cadence as the agents worker's schedule sweep. A due batch
// job fires within ~15s on average, and the sweep is cheap: one indexed
// select plus optimistic updates.
const SCHEDULE_SWEEP_MS = 30_000;

function registerBatchJobHandlers(): void {
  registerHandler(BATCH_JOB_SOURCE, 'discover', createBatchDiscoverHandler(batchJobQueue.producer));
  registerHandler(BATCH_JOB_SOURCE, 'item', createBatchItemHandler());
  logger.info('registered the batch-job handlers (discover, item)', {
    component: 'worker/batch-jobs-loop',
  });
}

const loop = createEventLoop({
  claim: () => batchJobQueue.consumer.claim(),
  complete: (event, outcome) => batchJobQueue.consumer.complete(event, outcome),
  fail: (event, error) => batchJobQueue.consumer.fail(event, error),
  handlerFor,
  label: 'worker/batch-jobs-loop',
});

async function main(): Promise<void> {
  await attachPersistentLogging();
  registerBatchJobHandlers();

  // why: on its own timer, apart from the queue consumption loop below, so
  // a quiet queue never delays a due schedule.
  const stopSweep = schedulePeriodicSweep(
    logger,
    'batch job schedules',
    'worker/batch-jobs-schedule',
    SCHEDULE_SWEEP_MS,
    createBatchScheduleSweep(batchJobQueue.producer)
  );

  logger.info('started {application} {version}, consuming the batch-job queue', {
    component: 'worker/batch-jobs-loop',
  });
  await loop.run();
  stopSweep();
  logger.info('stopped: the batch-job queue is no longer consumed and the schedule sweep is off', {
    component: 'worker/batch-jobs-loop',
  });
  await logger.flush();
  await closeDataStore();
}

function shutdown(signal: string): void {
  logger.info('received {signal}; finishing the current event, then stopping', {
    component: 'worker/batch-jobs-loop',
    signal,
  });
  loop.stop();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

void main();
