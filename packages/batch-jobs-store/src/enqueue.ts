/**
 * why: every message is tagged source `batch:{batchJobId}`, the embedding_jobs
 * provider-lane precedent applied per batch instead of per connector, so one
 * huge batch's items cannot starve a smaller concurrent batch's. The handler
 * dispatch (the colon fallback in apps/worker/src/handlers.ts) routes every
 * lane to the same registered handler, whichever batch tagged it.
 */

import type { QueueProducer } from '@renkei/queue';

export const BATCH_JOB_SOURCE = 'batch';

export async function enqueueDiscover(producer: QueueProducer, batchJobId: string): Promise<void> {
  const enqueued = await producer.enqueue({
    source: `${BATCH_JOB_SOURCE}:${batchJobId}`,
    type: 'discover',
    payload: { batchJobId },
  });
  if (!enqueued.ok) throw new Error(`could not enqueue discovery for batch ${batchJobId}`);
}

export async function enqueueItem(
  producer: QueueProducer,
  batchJobId: string,
  itemId: string
): Promise<void> {
  const enqueued = await producer.enqueue({
    source: `${BATCH_JOB_SOURCE}:${batchJobId}`,
    type: 'item',
    payload: { batchJobId, itemId },
  });
  if (!enqueued.ok) throw new Error(`could not enqueue item ${itemId} for batch ${batchJobId}`);
}
