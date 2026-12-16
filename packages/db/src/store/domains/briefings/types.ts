/** invariant: one row per person; it holds only their latest briefing. */
export interface BriefingRecord {
  subject: string;
  /**
   * invariant: JSON sealed under the person's automation key; null until their
   * first one has been written.
   */
  content: string | null;
  generatedAt: Date | null;
  /** invariant: null while the person has their briefing turned off. */
  nextRunAt: Date | null;
  /** invariant: null when none is being written. */
  runningSince: Date | null;
  /**
   * invariant: null after an attempt that wrote one; otherwise why the last
   * attempt left the old briefing standing.
   */
  lastError: string | null;
  createdAt: Date;
}

/** invariant: the latest only per connector, sealed like the briefing. */
export interface BriefingDigestRecord {
  subject: string;
  /** example: the capability key 'jira', 'microsoft' or 'mcp-<slug>'. */
  connector: string;
  content: string;
  generatedAt: Date;
}

/**
 * why: who gets one, when, and from which connectors is the caller's rule. The
 * store keeps the rows and the one race that matters, two sweeps finding the
 * same briefing due.
 */
export interface BriefingStore {
  get(subject: string): Promise<BriefingRecord | null>;
  /**
   * invariant: only people known to the organization with no briefing row yet,
   * ordered by subject.
   */
  listUnenrolled(limit: number): Promise<string[]>;
  /** invariant: false when they already had a row. */
  enroll(subject: string, nextRunAt: Date | null): Promise<boolean>;
  /** invariant: the longest overdue first, ties by subject. */
  listDue(now: Date, limit: number): Promise<{ subject: string; nextRunAt: Date }[]>;
  /**
   * invariant: moves only a briefing still due at `observed`, so of several
   * sweeps that saw the same row, one gets true.
   */
  advance(subject: string, observed: Date, next: Date | null): Promise<boolean>;
  /** invariant: makes the row if the person has none; null turns their briefing off. */
  schedule(subject: string, nextRunAt: Date | null): Promise<void>;
  start(subject: string, at: Date): Promise<void>;
  /** invariant: it replaces the last one, and nothing is in hand or wrong any more. */
  save(subject: string, briefing: { content: string; generatedAt: Date }): Promise<void>;
  /** invariant: the old briefing stands, with the reason beside it. */
  fail(subject: string, error: string): Promise<void>;
  /** invariant: ordered by connector. */
  listDigests(subject: string): Promise<BriefingDigestRecord[]>;
  /** invariant: it replaces the one before. */
  saveDigest(digest: BriefingDigestRecord): Promise<void>;
  /** why: a connector they disconnected or left out must not keep speaking. */
  deleteDigestsExcept(subject: string, connectors: string[]): Promise<number>;
}
