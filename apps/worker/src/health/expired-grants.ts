/**
 * why: a live grant's `expires_at` sits about an hour ahead, moved forward by
 * every tool call, watch poll or subscription renewal. One whose expiry is
 * months past has been touched by nothing for months. It is stale ciphertext
 * that makes whatever is still bound to it (a content watch, a webhook row)
 * fail with confusing refresh errors instead of a clean "not connected".
 * refresh.ts deletes a grant the moment a provider says GRANT_REVOKED; this
 * sweep reaches the grants nobody asks to refresh.
 *
 * vendor: every provider Renkei connects expires a refresh token after about 90
 * days of inactivity (Atlassian and Microsoft say so explicitly).
 *
 * invariant: a watch bound to a deleted grant shows a per-row error on its next
 * poll and can be rebound with the watch repair action, cursor intact.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';
import { whoHas } from '../log-actor';

const COMPONENT = 'grants/expiry-sweep';

/** why: every 6 hours, because dead grants are not urgent, only accumulating. */
export const EXPIRED_GRANTS_SWEEP_INTERVAL_MS = 6 * 60 * 60_000;

/**
 * why: 90 days past expiry matches the providers' own inactivity expiry. Below
 * that a refresh token could in principle still work, and deleting a working
 * credential is the one mistake this sweep must never make.
 */
export const GRANT_STALE_DAYS = 90;

/** why: capped per pass because this is hygiene, not a purge race. */
const MAX_DELETES_PER_PASS = 100;

export async function sweepExpiredGrants(): Promise<void> {
  const store = getDataStore();

  let stale: { provider: string; accountId: string }[];
  try {
    stale = await store.providerGrants.listStaleExpired(GRANT_STALE_DAYS, MAX_DELETES_PER_PASS);
  } catch (error) {
    logger.error('stale provider grants could not be listed; this pass deleted nothing: {error}', {
      component: COMPONENT,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  if (stale.length === 0) return;

  for (const grant of stale) {
    // why: read before the delete takes the row away.
    const owner = await whoHas(grant.accountId);
    try {
      // invariant: re-checked in the delete itself. A refresh that landed
      // between the listing and now has moved expires_at forward, and that
      // grant is alive again: the race must lose to the refresh, not to the
      // sweep.
      await store.providerGrants.deleteIfStale(grant.provider, grant.accountId, GRANT_STALE_DAYS);
      // why: one line per deletion, with everything needed to answer "where did
      // my connection go" from the logs alone.
      logger.info(
        "{actor}'s {provider} grant was deleted: it expired more than {staleDays} days ago and nothing had refreshed it since",
        {
          component: COMPONENT,
          ...owner,
          provider: grant.provider,
          accountId: grant.accountId,
          staleDays: GRANT_STALE_DAYS,
        }
      );
    } catch (error) {
      logger.warn(
        "{actor}'s stale {provider} grant could not be deleted; it is tried again next pass: {error}",
        {
          component: COMPONENT,
          ...owner,
          provider: grant.provider,
          accountId: grant.accountId,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }
}
