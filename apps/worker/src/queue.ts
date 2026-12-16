/**
 * invariant: `events` carries webhook and interactive traffic, `embedding_jobs`
 * everything that talks to the org-configured embeddings endpoint (Decision
 * #20), and `batch_job_messages` the per-item fan-out of batch jobs
 * (document-ocr-pipeline and future kinds), consumed by the dedicated
 * batch-jobs-worker entrypoint.
 *
 * vendor: row-locked claims (FOR UPDATE SKIP LOCKED) let any number of worker
 * instances consume any queue; ordering keys keep purge, ingest and delete
 * sequences serial where producers asked for it.
 *
 * why: `ClaimedEvent` is the historical name for the queue package's
 * ClaimedMessage, re-exported so the handler modules stay adapter-agnostic.
 */

import { webhookEventsQueue, embeddingJobsQueue, batchJobsQueue } from '@renkei/queue';
import type { Queue } from '@renkei/queue';

export type { ClaimedMessage as ClaimedEvent, Disposition } from '@renkei/queue';

/**
 * invariant: WORKER_EVENT_SOURCES fixates this worker instance on a
 * comma-separated list of event sources ('webex,zoom'). Unset, the instance
 * consumes every source. Claims are fair across sources either way; fixation is
 * for dedicating whole instances (one container that only serves chat while
 * another drains the rest).
 *
 * why: each listed source implies its `domain:{source}` lane too. A provider
 * handler ends by publishing a domain event (domain-events.ts), and an instance
 * fixated on the provider must also dispatch what it publishes, or its events
 * would pile up waiting for an unfixated sibling.
 *
 * invariant: a fixated deployment must list these on some instance, because
 * nothing else drains them. 'mailjobs': the async Outlook bulk mail jobs
 * (handlers/mail-bulk-jobs.ts). 'batch': the batch-jobs worker publishes its
 * `domain:batch` lifecycle events (batch-jobs/lifecycle.ts) onto this queue for
 * this worker to dispatch to agents. 'deployments': the web app and the
 * deployment-health sweep enqueue deployment and health changes there
 * (deployments/changes.ts). 'filetransfers': a stored file moving into a
 * workspace is queued there a slice at a time (handlers/file-transfers.ts).
 */
function eventSourcesFromEnv(): readonly string[] | undefined {
  const raw = process.env.WORKER_EVENT_SOURCES;
  if (!raw) return undefined;
  const sources = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return sources.length > 0 ? sources.flatMap((s) => [s, `domain:${s}`]) : undefined;
}

export const eventsQueue: Queue = webhookEventsQueue({ sources: eventSourcesFromEnv() });
export const embeddingQueue: Queue = embeddingJobsQueue();
export const batchJobQueue: Queue = batchJobsQueue();
