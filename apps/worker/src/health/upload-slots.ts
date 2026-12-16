/**
 * why: the POST route's conditional claim already refuses a 'pending' slot past
 * expires_at, but check_file_upload should report "expired" from the row
 * itself, not recompute it forever.
 *
 * Slots are minted per upload and live 15 minutes. A day of history is plenty
 * for "did my upload land" while keeping the table from accreting.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';

export const UPLOAD_SLOTS_SWEEP_INTERVAL_MS = 60 * 60_000;

const RETENTION_DAYS = 1;
const RETENTION_BATCH = 500;

export function createUploadSlotsSweep() {
  return async function sweep(): Promise<void> {
    const store = getDataStore();
    const expiredCount = await store.uploadSlots.expireStale();
    if (expiredCount > 0) {
      logger.info(
        'marked {count} pending upload slot(s) as expired: their deadline passed with no upload',
        {
          component: 'uploadslots/sweep',
          count: expiredCount,
        }
      );
    }

    const deleted = await store.uploadSlots.pruneSettled(RETENTION_DAYS, RETENTION_BATCH);
    if (deleted > 0) {
      logger.info('pruned {count} settled upload slot(s) older than {days} day(s)', {
        component: 'uploadslots/sweep',
        count: deleted,
        days: RETENTION_DAYS,
      });
    }
  };
}
