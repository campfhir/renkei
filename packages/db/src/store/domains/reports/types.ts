/**
 * What people tell the organization's administrators: a problem they
 * reported, or a thumbs up or down on a chat reply (migration 263). Stored
 * in the clear, as sent; who may read or remove a row is the caller's rule
 * (administrators), not the store's.
 */

export type ReportKind = 'issue' | 'rating';
export type ReportRating = 'up' | 'down';

export interface ReportRecord {
  id: string;
  /** Who sent it. */
  subject: string;
  kind: ReportKind;
  /** A rating's thumb; null on an issue. */
  rating: ReportRating | null;
  comment: string | null;
  /** The page the person was on, as a path of the app. */
  page: string | null;
  /** The chat a rating is about, or an issue was reported from; the chat may be gone since. */
  chatId: string | null;
  /** The reply rated: its turn in the chat. */
  turnKey: string | null;
  model: string | null;
  /** What the person agreed to attach, as the application shaped it. */
  details: unknown;
  /** When a rating was counted into the administrators' digest; null until then, and on an issue. */
  announcedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ReportIssueInput {
  subject: string;
  comment: string;
  page: string | null;
  chatId: string | null;
  details: unknown;
}

export interface ReportRatingInput {
  subject: string;
  chatId: string;
  turnKey: string;
  rating: ReportRating;
  comment: string | null;
  model: string | null;
  details: unknown;
  /** When the person rated; a changed rating keeps its first `createdAt`. */
  now: Date;
}

export interface ReportStore {
  /** File a reported problem. */
  fileIssue(input: ReportIssueInput): Promise<ReportRecord>;
  /**
   * A person's rating of one reply: the first makes the row, a later one
   * changes its thumb, comment, model and details. A rating already counted
   * into a digest is not counted again for being changed.
   */
  rate(input: ReportRatingInput): Promise<ReportRecord>;
  /** Take a person's rating of a reply back; false when there was none. */
  unrate(subject: string, chatId: string, turnKey: string): Promise<boolean>;
  /** A person's own ratings in a chat, by turn. */
  ratingsOf(subject: string, chatId: string): Promise<{ turnKey: string; rating: ReportRating }[]>;
  get(id: string): Promise<ReportRecord | null>;
  /** The newest first (ties by id), of one kind or of both. */
  list(options: { kind?: ReportKind; limit: number }): Promise<ReportRecord[]>;
  /** Remove these; returns how many went. */
  delete(ids: string[]): Promise<number>;
  /**
   * The administrators' digest of ratings: count every rating not yet
   * announced and mark it announced at `now`, in one statement, so of
   * several callers one gets the count. Nothing is taken, and zeros come
   * back, while a rating announced after `quietSince` exists: a digest at
   * most once per that span.
   */
  claimRatingsDigest(now: Date, quietSince: Date): Promise<{ up: number; down: number }>;
}
