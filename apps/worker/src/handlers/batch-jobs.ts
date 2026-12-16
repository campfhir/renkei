import type { QueueProducer } from '@renkei/queue';
import type { EventHandler } from '../handlers';
import { getBatchJobKind } from '../batch-jobs/kinds';
import * as store from '../batch-jobs/store';
import type { BatchJobRow } from '../batch-jobs/store';
import { enqueueItem } from '../batch-jobs/enqueue';
import { announceBatchFinished, announceBatchStarted } from '../batch-jobs/lifecycle';
import { logger } from '../logger';
import { whoIs } from '../log-actor';
import { isRecord } from '@renkei/guards';

const COMPONENT = 'batch-jobs/run';

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * invariant: every terminal transition funnels through here. The store
 * resolves to the finalized row only for the one call that actually ended
 * the batch, and only that call announces it. A redelivery or a lost race
 * gets undefined and says nothing.
 */
async function finalize(transition: Promise<BatchJobRow | undefined>): Promise<void> {
  const finished = await transition;
  if (finished) await announceBatchFinished(finished);
}

async function about(batch: Pick<BatchJobRow, 'id' | 'subject' | 'name' | 'kind'>) {
  return {
    component: COMPONENT,
    ...(await whoIs(batch.subject)),
    batchJobId: batch.id,
    name: batch.name,
    kind: batch.kind,
  };
}

export function createBatchDiscoverHandler(producer: QueueProducer): EventHandler {
  return async (event) => {
    const payload: unknown = event.payload;
    const batchJobId = isRecord(payload) ? str(payload.batchJobId) : '';

    const batch = batchJobId ? await store.getBatch(batchJobId) : undefined;
    if (!batch) {
      logger.warn('a discover message named a batch that no longer exists; it was dropped', {
        component: COMPONENT,
        batchJobId: batchJobId || '(missing)',
      });
      return;
    }

    if (batch.status !== 'queued') {
      if (batch.status === 'discovering') {
        // invariant: a previous delivery died mid-discovery. Never re-run it (that
        // would create duplicate items); finalize and let the caller start over.
        await finalize(store.failBatch(batch.id, 'worker restarted mid-discovery'));
        logger.warn(
          '{actor}\'s batch "{name}" was ended as failed: the worker restarted mid-discovery, and discovery is never re-run: {error}',
          {
            ...(await about(batch)),
            error: 'worker restarted mid-discovery',
          }
        );
      }
      return; // invariant: terminal, or just finalized: a redelivery is an idempotent no-op.
    }

    const claimed = await store.beginDiscovery(batch.id);
    if (!claimed) return; // why: lost the claim race to a concurrent delivery.
    // invariant: the claim is the one moment the batch begins work, so "started"
    // is announced exactly once too.
    await announceBatchStarted(claimed);

    const kind = getBatchJobKind(claimed.kind);
    if (!kind) {
      await finalize(store.failBatch(claimed.id, `Unknown batch kind "${claimed.kind}".`));
      logger.warn(
        '{actor}\'s batch "{name}" was ended as failed: its kind "{kind}" is unknown to this worker',
        {
          ...(await about(claimed)),
          error: `Unknown batch kind "${claimed.kind}".`,
        }
      );
      return;
    }

    let discovered: Awaited<ReturnType<typeof kind.discover>>;
    try {
      discovered = await kind.discover(claimed);
    } catch (error) {
      logger.error(
        '{actor}\'s batch "{name}" was ended as failed: discovering its items threw: {error}',
        {
          ...(await about(claimed)),
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        }
      );
      await finalize(
        store.failBatch(claimed.id, error instanceof Error ? error.message : String(error))
      );
      return;
    }
    if (!discovered.ok) {
      logger.warn(
        '{actor}\'s batch "{name}" was ended as failed: its items could not be discovered: {error}',
        {
          ...(await about(claimed)),
          error: discovered.error ?? 'Discovery failed.',
        }
      );
      await finalize(store.failBatch(claimed.id, discovered.error ?? 'Discovery failed.'));
      return;
    }

    const items = discovered.items ?? [];
    const skippedItems = discovered.skipped ?? [];

    // invariant: what discovery decided not to run is still written down, as
    // items the batch page can list under "Skipped" with their reason. It is
    // never enqueued, and never counted as work to wait for.
    for (const itemPayload of skippedItems) {
      await store.insertItem(claimed.id, itemPayload, {
        status: 'skipped',
        result: { skipped: true, reason: str(itemPayload.skipReason) || 'already-processed' },
      });
    }

    if (items.length === 0) {
      await finalize(store.completeEmptyBatch(claimed.id, skippedItems.length));
      return;
    }

    // invariant: one round trip per item (insert, then enqueue its message), so a
    // mid-loop crash leaves a consistent prefix: every item created so far is
    // already enqueued.
    //
    // why: sequential on purpose at this scale (thousands, not millions).
    //
    // todo: chunk this if a batch's discovery phase becomes the bottleneck.
    let created = 0;
    for (const itemPayload of items) {
      const item = await store.insertItem(claimed.id, itemPayload);
      await enqueueItem(producer, claimed.id, item.id);
      created += 1;
    }
    // why: activation can itself be the terminal transition when every item
    // already landed (see activateBatch), so it goes through finalize too.
    await finalize(
      store.activateBatch(claimed.id, created + skippedItems.length, skippedItems.length)
    );
    logger.info(
      '{actor}\'s batch "{name}" discovered {count} item(s), each now queued, and skipped {skipped} already processed',
      {
        ...(await about(claimed)),
        count: created,
        skipped: skippedItems.length,
      }
    );
  };
}

export function createBatchItemHandler(): EventHandler {
  return async (event) => {
    const payload: unknown = event.payload;
    const batchJobId = isRecord(payload) ? str(payload.batchJobId) : '';
    const itemId = isRecord(payload) ? str(payload.itemId) : '';

    const batch = batchJobId ? await store.getBatch(batchJobId) : undefined;
    const item = itemId ? await store.getItem(itemId) : undefined;
    if (!batch || !item || item.batch_id !== batch.id) {
      logger.warn(
        'an item message named a batch item (or batch) that no longer exists; it was dropped',
        {
          component: COMPONENT,
          batchJobId: batchJobId || '(missing)',
          itemId: itemId || '(missing)',
        }
      );
      return;
    }

    if (item.status !== 'pending') {
      if (item.status === 'processing') {
        // invariant: a previous delivery died mid-item. Never re-run it, because the
        // kind's item work may bill per call (OCR does); finalize as failed.
        await finalize(
          store.recordItemOutcome(batch.id, item.id, {
            ok: false,
            error: 'worker restarted mid-item',
          })
        );
        logger.warn(
          'an item of {actor}\'s batch "{name}" was ended as failed: the worker restarted mid-item, and item work is never re-run',
          {
            ...(await about(batch)),
            itemId: item.id,
          }
        );
      }
      return; // invariant: terminal, so a redelivery is an idempotent no-op.
    }

    const claimed = await store.claimItem(item.id);
    if (!claimed) return; // why: lost the claim race to a concurrent delivery.

    const kind = getBatchJobKind(batch.kind);
    if (!kind) {
      await finalize(
        store.recordItemOutcome(batch.id, claimed.id, {
          ok: false,
          error: `Unknown batch kind "${batch.kind}".`,
        })
      );
      logger.error(
        'an item of {actor}\'s batch "{name}" was ended as failed: its kind "{kind}" is unknown to this worker',
        {
          ...(await about(batch)),
          itemId: claimed.id,
        }
      );
      return;
    }

    let outcome: store.ItemOutcome;
    try {
      outcome = await kind.runItem(batch, claimed);
    } catch (error) {
      outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
      logger.error('an item of {actor}\'s batch "{name}" threw and was ended as failed: {error}', {
        ...(await about(batch)),
        itemId: claimed.id,
        error: outcome.error,
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
    if (!outcome.ok) {
      // why: the item row keeps the reason too, but only the log reaches Activity.
      logger.warn(
        'an item of {actor}\'s batch "{name}" failed; the batch page shows the reason beside the item: {error}',
        {
          ...(await about(batch)),
          itemId: claimed.id,
          error: outcome.error,
        }
      );
    }
    // why: whichever item lands last finalizes the batch and announces it.
    // `finalize` is outside the try so an announcement problem is never
    // recorded as the item having failed.
    await finalize(store.recordItemOutcome(batch.id, claimed.id, outcome));
  };
}
