import type {
  DecryptFn,
  EncryptFn,
  LogAdapter,
  LogQueryOptions,
  LogRow,
} from '@campfhir/bored-logs';
import type { E2ERegistrationStore } from '@campfhir/bored-logs/server';

/** invariant: both or neither, as the adapter wants them. */
export interface LogCipher {
  encrypt: EncryptFn;
  decrypt: DecryptFn;
}

/**
 * invariant: the rows (`logs`, `log_attr`, …) are written by the logging
 * adapter (@campfhir/bored-logs), never by the app.
 */
export interface ActivityLogStore {
  /**
   * invariant: the window's start is inclusive and its end exclusive, and
   * `limit` is capped at 1000. Ties on the timestamp come back in no defined
   * order, so a caller (and a scenario) that needs one keeps timestamps
   * distinct.
   *
   * vendor: the adapter defaults the window to the last 24 hours and now, and
   * rejects with its own message a query it refuses (an unknown level).
   */
  search(options: LogQueryOptions, cipher?: LogCipher): Promise<LogRow[]>;
  grantNamesByAccountIds(
    accountIds: string[]
  ): Promise<{ providerAccountId: string; displayName: string }[]>;
  /**
   * invariant: records below `level` (default 'info') are dropped; with a
   * cipher, secure() values are stored encrypted.
   *
   * vendor: bored-logs' own PostgresAdapter batches its writes; `flush` writes
   * now, `close` stops its timers.
   */
  writer(options?: { level?: string; cipher?: LogCipher }): LogAdapter;
  shippingRegistrations(): E2ERegistrationStore;
  /**
   * invariant: records logged at or before `until` go with their attributes and
   * blobs, in one atomic step. Callers loop until a batch comes back short.
   *
   * why: no ORDER BY, so the purge stays an index walk; which records a partial
   * batch takes is Postgres's choice.
   */
  purgeBefore(until: Date, limit: number): Promise<number>;
}
