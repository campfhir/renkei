/**
 * why: dependency-free so it is testable without a database and shared
 * verbatim by every adapter (Postgres, in-memory, and whatever broker
 * replaces them).
 */

import type { Disposition } from './contract';

export interface RetryPolicy {
  /** invariant: counts deliveries; at this many a failure dead-letters instead of retrying. */
  maxAttempts: number;
  /** invariant: the first retry's delay; it doubles per attempt. */
  baseDelaySeconds: number;
  maxDelaySeconds: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 5,
  baseDelaySeconds: 30,
  maxDelaySeconds: 3600,
};

export function failureDisposition(
  attempts: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY
): Disposition {
  if (attempts >= policy.maxAttempts) return { status: 'dead' };
  return {
    status: 'retry',
    delaySeconds: Math.min(policy.baseDelaySeconds * 2 ** (attempts - 1), policy.maxDelaySeconds),
  };
}
