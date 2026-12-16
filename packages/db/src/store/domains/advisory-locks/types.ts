/**
 * invariant: one runner across worker processes. The lock is a session-level
 * advisory lock (`pg_try_advisory_lock(hashtext(namespace), hashtext(name))`),
 * released on the same pinned connection that took it.
 */
export interface AdvisoryLockStore {
  /**
   * invariant: the lock is released even when `fn` throws (the throw
   * propagates). Resolves false, without calling `fn`, when someone else holds
   * it.
   */
  withTryLock(namespace: string, name: string, fn: () => Promise<void>): Promise<boolean>;
}
