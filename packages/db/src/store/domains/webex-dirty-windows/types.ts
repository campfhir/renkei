/**
 * invariant: a captured message marks its (room, UTC day) dirty
 * (`webex_dirty_windows`), and the windows sweep coalesces the marks into one
 * rebuild per window once they go quiet.
 */
export interface WebexDirtyWindowRecord {
  roomId: string;
  /** invariant: the UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  /** invariant: a watcher whose token can refetch the day; null when none was known. */
  subject: string | null;
  markedAt: Date;
}

export interface WebexDirtyWindowStore {
  /**
   * invariant: idempotent per (room, day). A second mark refreshes `markedAt`
   * (the sweep's quiet-period debounce keys on it) and keeps the stored watcher
   * when this mark names none.
   */
  markDirty(roomId: string, day: string, subject: string | null): Promise<void>;
  /** invariant: null when the window is not dirty. */
  find(roomId: string, day: string): Promise<WebexDirtyWindowRecord | null>;
  /** invariant: marks made at or before `markedBefore`, oldest first (ties by room, then day). */
  listQuiet(markedBefore: Date, limit: number): Promise<WebexDirtyWindowRecord[]>;
  /**
   * invariant: with `markedAt`, the mark goes only if it has not been re-marked
   * since (compared to the millisecond, the precision a record carries).
   * Returns how many went (0 or 1).
   */
  delete(roomId: string, day: string, options?: { markedAt?: Date }): Promise<number>;
  /** invariant: a window already marked is left unchanged. */
  markIfAbsent(roomId: string, day: string, subject: string | null): Promise<void>;
}
