/**
 * why: recurring automated notifications repeat almost verbatim (a timestamp,
 * a name or a file differs) but are never byte-for-byte identical, so
 * `log.ts`'s exact-hash dedup alone misses them.
 *
 * why: not `@renkei/knowledge`'s search API, because this isn't a retrieval
 * query with an ACL gate to satisfy. It is an internal "have we already
 * embedded something almost exactly like this" check scoped to the tenant
 * that produced both sides, with no cross-user disclosure question involved.
 */

import { getDataStore } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';

/**
 * invariant: a pgvector cosine distance at or under this counts as a near-duplicate (0.02
 * means at least 98% cosine similarity).
 */
export const NEAR_DUPLICATE_MAX_DISTANCE = 0.02;

/** why: bounds the scan, and mirrors the exact-hash dedup window. */
const NEAR_DUPLICATE_LOOKBACK_DAYS = 30;

export interface NearDuplicateScope {
  /**
   * why: the message's own chunks are excluded from the scan. Without that,
   * re-processing an already-indexed message finds itself at distance 0, calls
   * itself a duplicate, and deletes the chunk. A re-index pass then empties the
   * mail index one message at a time, every step reporting success.
   */
  refId: string;
  /**
   * why: the namespace to compare within is a ref-id prefix
   * ('alice@x.com/msg/'). Comparing tenant-wide meant one person's mail could
   * be suppressed by a colleague's similar mail and, once calendar shells were
   * in the index, by content from an entirely different connector.
   */
  refIdPrefix: string;
}

export async function hasNearDuplicateChunk(
  vector: readonly number[],
  scope: NearDuplicateScope
): Promise<Result<boolean, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () =>
      getDataStore().knowledgeChunks.nearestDistance(vector, {
        refIdPrefix: scope.refIdPrefix,
        excludeRefId: scope.refId,
        since: new Date(Date.now() - NEAR_DUPLICATE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000),
      }),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;

  const distance = result.val;
  return ok(distance !== null && distance <= NEAR_DUPLICATE_MAX_DISTANCE);
}
