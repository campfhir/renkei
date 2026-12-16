/**
 * why: a job updates its row on every settled chunk, so an hour of silence on a
 * 'running' job means the worker died mid-run (and the queue's redelivery
 * already finalized it, or will). The status tool must never show "running"
 * forever.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';

export const MAIL_JOBS_SWEEP_INTERVAL_MS = 60 * 60_000;

/** invariant: silence longer than this on a running job means the worker died mid-run. */
const STALL_MINUTES = 60;

const RETENTION_DAYS = 30;
const RETENTION_BATCH = 500;

export function createMailJobsSweep() {
  return async function sweep(): Promise<void> {
    const store = getDataStore();
    const stalledCount = await store.mailBulkJobs.failStalled(
      STALL_MINUTES,
      'job stalled; the worker likely restarted mid-run'
    );
    if (stalledCount > 0) {
      logger.warn(
        'ended {count} stalled mail bulk job(s) as failed: their worker went quiet for over {minutes} minutes mid-run',
        {
          component: 'mailjobs/sweep',
          count: stalledCount,
          minutes: STALL_MINUTES,
        }
      );
    }

    const deleted = await store.mailBulkJobs.pruneFinished(RETENTION_DAYS, RETENTION_BATCH);
    if (deleted > 0) {
      logger.info('pruned {count} finished mail bulk job(s) older than {days} day(s)', {
        component: 'mailjobs/sweep',
        count: deleted,
        days: RETENTION_DAYS,
      });
    }
  };
}
