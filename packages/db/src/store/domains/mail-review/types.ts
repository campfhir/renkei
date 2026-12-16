/**
 * security: the email classification log is the one sanitizer table that
 * carries message content (a bounded excerpt). Every read here is scoped by
 * owner, except the content-free sender counts and the operator's
 * rule-suggestion evidence (`suggestionEvidence`, excerpts only, never shown
 * back to anyone).
 *
 * invariant: `ownerUpn` arrives lower-cased from the caller.
 */
export interface ClassificationEntryRecord {
  id: string;
  provider: string;
  refId: string;
  ownerUpn: string;
  accountId: string | null;
  category: string;
  matchedRuleId: string | null;
  senderKey: string | null;
  templateId: string | null;
  templateVersion: number | null;
  matchScore: number | null;
  contentHash: string | null;
  needsReview: boolean;
  excerpt: string;
}

export interface OwnClassificationRecord {
  refId: string;
  provider: string;
  accountId: string | null;
  category: string;
  senderKey: string | null;
  needsReview: boolean;
  matchScore: number | null;
  excerpt: string;
  overrideAction: string | null;
  createdAt: Date;
}

/** security: read across every owner's log, for the operator's rule-suggestion pass. */
export interface MailReviewSuggestionEvidenceRecord {
  /** invariant: rows someone corrected, newest correction first (ties by id), at most `limit`. */
  corrected: { excerpt: string; category: string; overrideCategory: string }[];
  /**
   * invariant: uncorrected rows the classifier was unsure about, newest first
   * (ties by id), filling up to `limit` together with `corrected`.
   */
  unsure: { excerpt: string; category: string }[];
}

export interface MailReviewStore {
  /**
   * invariant: keyed by (provider, refId). A re-classification replaces the
   * outcome and touches `updatedAt`, keeping the owner, account and id of the
   * first record.
   */
  record(entry: ClassificationEntryRecord): Promise<void>;
  /**
   * invariant: true when another of this owner's messages with the same content
   * hash, logged within the lookback window, is in the index right now: a
   * knowledge chunk of its provider whose ref id is the message's, or the
   * message's followed by `#…`.
   */
  hasIndexedDuplicate(scope: {
    contentHash: string;
    ownerUpn: string;
    refId: string;
    lookbackDays: number;
  }): Promise<boolean>;
  /** invariant: needs-review first, then newest (ties by id). */
  listForOwner(
    ownerUpn: string,
    category: string,
    page: { limit: number; offset: number }
  ): Promise<OwnClassificationRecord[]>;
  /** invariant: only categories the owner has rows in, by category. */
  countByCategory(ownerUpn: string): Promise<{ category: string; count: number }[]>;
  /** invariant: by provider, then id, should two providers share the ref id. */
  getOwnRow(ownerUpn: string, refId: string): Promise<OwnClassificationRecord | null>;
  /**
   * invariant: the correction lands on every row of the owner's with this ref
   * id; resolves to how many rows changed.
   */
  setOverride(
    ownerUpn: string,
    refId: string,
    override: { action: string; category: string | null; senderKey: string | null }
  ): Promise<number>;
  /**
   * security: content-free. Per sender key, how many rows logged within the
   * lookback window are flagged for review: the admin's template health. By
   * sender key.
   */
  needsReviewCounts(lookbackDays: number): Promise<{ senderKey: string; count: number }[]>;
  /** invariant: at most `limit` in all, corrections and unsure rows together. */
  suggestionEvidence(limit: number): Promise<MailReviewSuggestionEvidenceRecord>;
}
