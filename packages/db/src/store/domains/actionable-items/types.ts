export interface ActionableItemRecord {
  id: string;
  source: string;
  kind: string;
  status: string;
  title: string;
  summary: string;
  /** invariant: parsed JSON, unread. */
  evidence: unknown;
  result: unknown;
  suggestedAction: unknown;
  runId: string | null;
  /**
   * invariant: `agentId` is the agent that raised it (`created_by_agent_id`);
   * `agentName` is that agent's name while it exists.
   */
  agentId: string | null;
  agentName: string | null;
  ownerSubject: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  archivedAt: Date | null;
}

/** invariant: `evidence` and `suggestedAction` are stored as JSON. */
export interface NewActionableItem {
  id: string;
  source: string;
  /** invariant: absent takes the column's own default. */
  kind?: string;
  title: string;
  summary: string;
  evidence: unknown;
  suggestedAction: unknown;
  /** invariant: null is tenant-wide. */
  ownerSubject: string | null;
  createdBy: string | null;
  createdByAgentId: string | null;
}

/**
 * invariant: "visible to a subject" is one rule everywhere: a card with no
 * owner is tenant-wide, an owned card only its owner's. Ids arrive from URLs; a
 * malformed one is refused (22P02), as Postgres does.
 */
export interface ActionableItemStore {
  /**
   * invariant: newest first (ties by id), `offset` then `limit`. Archived cards
   * only with `includeArchived`.
   */
  listVisible(
    subject: string,
    options: { limit: number; offset?: number; includeArchived: boolean; status?: string }
  ): Promise<ActionableItemRecord[]>;
  /** invariant: a new card starts `suggested`. */
  create(card: NewActionableItem): Promise<void>;
  /**
   * invariant: only a card the subject owns, created over MCP (`created_by`
   * set) and still `suggested`. Returns how many rows changed (0: not theirs to
   * change).
   */
  updateOwnCreated(
    subject: string,
    id: string,
    patch: { title?: string; summary?: string; evidence?: unknown }
  ): Promise<number>;
  /**
   * invariant: only the subject's own still-`suggested` card; dismissing also
   * archives it. Returns rows changed.
   */
  dismissOwn(subject: string, id: string): Promise<number>;
  /** invariant: only the subject's own already-decided, unarchived card. Returns rows changed. */
  archiveOwnDecided(subject: string, id: string): Promise<number>;
  /** invariant: null when the subject cannot see it. */
  findVisible(subject: string, id: string): Promise<ActionableItemRecord | null>;
  /** invariant: archives a card of any status. */
  archive(id: string, by: string): Promise<void>;
  /** invariant: returns how many rows changed (0: not visible). */
  unarchive(subject: string, id: string): Promise<number>;
  /**
   * invariant: only a still-`suggested` card. `dismissed` also archives it, as
   * `by`. Returns how many rows changed, 0 when the card was no longer
   * suggested.
   */
  decide(id: string, by: string, decision: 'dismissed' | 'approved'): Promise<number>;
  /** invariant: called after an approved card ran. */
  recordOutcome(id: string, status: string, result: unknown): Promise<void>;
  /**
   * invariant: only a still-`suggested` card. `related` and `relatedElided` are
   * set in its evidence object and every other key kept. Returns how many rows
   * changed (0: decided meanwhile, or gone).
   */
  setRelatedEvidence(id: string, related: unknown[], relatedElided: unknown): Promise<number>;
}
