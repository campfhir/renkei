/** A person's Home briefing (migration 222): the latest one, and when the next is due. */
export interface BriefingRecord {
  subject: string;
  /**
   * The briefing document as JSON, sealed under the person's automation
   * key; null until their first one has been written.
   */
  content: string | null;
  generatedAt: Date | null;
  /** When the next one is due; null while the person has their briefing turned off. */
  nextRunAt: Date | null;
  /** Since when one is being written; null when none is. */
  runningSince: Date | null;
  /** Why the last attempt left the old briefing standing; null after one that was written. */
  lastError: string | null;
  createdAt: Date;
}

/** What one connector had to say for a person's briefing: the latest only, sealed like the briefing. */
export interface BriefingDigestRecord {
  subject: string;
  /** The connector's capability key ('jira', 'microsoft', 'mcp-<slug>'). */
  connector: string;
  content: string;
  generatedAt: Date;
}

/** One thing a person marked done on their briefing: its words sealed like the briefing. */
export interface BriefingDoneRecord {
  id: string;
  subject: string;
  content: string;
  doneAt: Date;
}

/**
 * Briefings and the per-connector digests they are written from. Who gets
 * one, when, and from which connectors is the caller's rule; the store
 * keeps the rows and the one race that matters, two sweeps finding the
 * same briefing due.
 */
export interface BriefingStore {
  get(subject: string): Promise<BriefingRecord | null>;
  /** People known to the organization who have no briefing row yet, by subject. */
  listUnenrolled(limit: number): Promise<string[]>;
  /** Give a person their row, due at `nextRunAt`. False when they already had one. */
  enroll(subject: string, nextRunAt: Date | null): Promise<boolean>;
  /** The briefings due at `now`, the longest overdue first (ties by subject). */
  listDue(now: Date, limit: number): Promise<{ subject: string; nextRunAt: Date }[]>;
  /**
   * Move a due briefing on to `next`, only where it is still due at
   * `observed`: of several sweeps that saw the same row, one gets true.
   */
  advance(subject: string, observed: Date, next: Date | null): Promise<boolean>;
  /**
   * Set when a person's next briefing is due, making their row if they
   * have none: their times changed, or they turned it off (null) or on.
   */
  schedule(subject: string, nextRunAt: Date | null): Promise<void>;
  /** One is being written, since `at`. */
  start(subject: string, at: Date): Promise<void>;
  /** A briefing was written: it replaces the last one, and nothing is in hand or wrong any more. */
  save(subject: string, briefing: { content: string; generatedAt: Date }): Promise<void>;
  /**
   * The briefing written at `generatedAt` put in other words, from the same
   * reading: when it was written stands. False when another has been
   * written since, which then stays.
   */
  redraft(subject: string, generatedAt: Date, content: string): Promise<boolean>;
  /** Nothing was written: the old briefing stands, with the reason beside it. */
  fail(subject: string, error: string): Promise<void>;
  /** A person's digests, by connector. */
  listDigests(subject: string): Promise<BriefingDigestRecord[]>;
  /** A connector's digest for a person; it replaces the one before. */
  saveDigest(digest: BriefingDigestRecord): Promise<void>;
  /**
   * Drop a person's digests for every connector but these: one they
   * disconnected or left out must not keep speaking. Returns how many went.
   */
  deleteDigestsExcept(subject: string, connectors: string[]): Promise<number>;
  /** What a person marked done since `since`, the latest first (ties by id). */
  listDone(subject: string, since: Date): Promise<BriefingDoneRecord[]>;
  addDone(done: BriefingDoneRecord): Promise<void>;
  /** Take one back. False when that person has none by that id. */
  deleteDone(subject: string, id: string): Promise<boolean>;
  /** Drop what a person marked done before `before`. Returns how many went. */
  deleteDoneBefore(subject: string, before: Date): Promise<number>;
}
