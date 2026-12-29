/**
 * The ratings digest sweep: tells the administrators who asked how many
 * chat replies were rated, at most once an hour (@renkei/notifications,
 * reports.ts). The sweep runs oftener than that so a digest is never much
 * later than its hour; the store's claim is what holds the hour, and makes
 * it safe for several replicas to sweep.
 */

import { sendRatingsDigest } from '@renkei/notifications';
import { logger } from './logger';

export const RATINGS_DIGEST_SWEEP_MS = 10 * 60_000;

export function createRatingsDigestSweep(clock: () => number = Date.now) {
  return async function sweepRatingsDigest(): Promise<void> {
    const digest = await sendRatingsDigest(new Date(clock()));
    if (digest.up + digest.down === 0) return;
    logger.info(
      'the hourly ratings digest counted {down} thumbs down and {up} thumbs up on chat replies and told {told} administrators',
      {
        component: 'worker-agents/ratings-digest',
        up: digest.up,
        down: digest.down,
        told: digest.told.length,
      }
    );
  };
}
