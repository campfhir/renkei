/**
 * why: the provider-facing sweeps (WebEx webhooks, Microsoft subscriptions,
 * content watches) are list-then-create against an external system, so two
 * worker processes running one concurrently can both see "missing" and both
 * create. Duplicate WebEx webhooks were double-delivering every message. An
 * advisory lock elects one runner per pass; the losers skip and try again next
 * interval, the cadence they would have kept anyway.
 *
 * The purely database-side hygiene sweeps (mail jobs, upload slots, firings)
 * stay unwrapped: their statements are idempotent, so concurrent passes are
 * redundant, never wrong.
 *
 * vendor: the lock is a Postgres session-level advisory lock, taken and
 * released on one pinned connection (`getDataStore().advisoryLocks`).
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';

/** why: the namespace half of the two-int advisory key, so other tools' locks can't collide. */
const LOCK_NAMESPACE = 'renkei-sweep';

export function withSweepLock(name: string, fn: () => Promise<void>): () => Promise<void> {
  return async () => {
    // invariant: the sweep's own failure propagates; a lock that could not be
    // taken at all (the database is down) skips the pass with a log line.
    let sweepFailed = false;
    let ran: boolean;
    try {
      ran = await getDataStore().advisoryLocks.withTryLock(LOCK_NAMESPACE, name, async () => {
        try {
          await fn();
        } catch (error) {
          sweepFailed = true;
          throw error;
        }
      });
    } catch (error) {
      if (sweepFailed) throw error;
      logger.error(
        'the {sweep} sweep lock could not be taken (database unavailable); this pass was skipped: {error}',
        {
          component: 'worker/sweep-lock',
          sweep: name,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return;
    }
    if (!ran) {
      logger.debug('another worker holds the {sweep} sweep lock; this pass was skipped', {
        component: 'worker/sweep-lock',
        sweep: name,
      });
    }
  };
}
