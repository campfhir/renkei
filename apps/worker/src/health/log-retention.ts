/**
 * vendor: a WITH clause's siblings share one snapshot in Postgres, so the three
 * DELETEs of `activityLogs.purgeBefore` all read the same captured batch of up
 * to BATCH_SIZE log ids. Nothing can be half-deleted or double-counted across
 * the blob, attribute and log tables.
 *
 * why: batched the way bored-logs' own purge is, one short atomic statement per
 * batch. What a capped pass leaves is picked up on the next,
 * LOG_RETENTION_SWEEP_INTERVAL_MS later.
 */

import { getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { logger } from '../logger';

const COMPONENT = 'logs/retention-sweep';

export const LOG_RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60_000;

/** why: the same order of magnitude as bored-logs' own purge batches. */
const BATCH_SIZE = 2_000;

/**
 * why: capped so a huge backlog cannot hold the sweep open indefinitely. The
 * remainder waits for the next pass.
 */
const MAX_BATCHES_PER_PASS = 50;

export async function sweepLogRetention(): Promise<void> {
  /**
   * invariant: a batch returns the number of `logs` rows removed; fewer than
   * BATCH_SIZE means there is nothing left to purge.
   */
  async function purge(until: Date): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_PASS; i++) {
      const deleted = await getDataStore().activityLogs.purgeBefore(until, BATCH_SIZE);
      total += deleted;
      if (deleted < BATCH_SIZE) break;
    }
    return total;
  }

  const settings = await getOrgSettings();
  const days = settings.ok ? settings.val.logRetentionDays : 0;
  // invariant: 0 (or unreadable) means logs are kept forever.
  if (days <= 0) return;

  const until = new Date(Date.now() - days * 24 * 60 * 60_000);
  try {
    const deleted = await purge(until);
    if (deleted > 0) {
      logger.info('purged {deleted} log row(s) older than {days} day(s)', {
        component: COMPONENT,
        deleted,
        days,
      });
    }
  } catch (error) {
    logger.error('the log purge failed partway; the remainder waits for the next pass: {error}', {
      component: COMPONENT,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
