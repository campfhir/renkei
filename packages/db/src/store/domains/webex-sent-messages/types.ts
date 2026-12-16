/**
 * why: the ledger (`webex_sent_messages`) holds the messages Renkei posted, so
 * the ingest can tell them from what a person wrote.
 */
export interface WebexSentMessageStore {
  /** invariant: a retried send of the same id is the same fact (no-op). */
  record(messageId: string, accountId: string | null): Promise<void>;

  find(messageId: string): Promise<{ messageId: string; accountId: string | null } | null>;
  /**
   * invariant: age is by the database's clock. Oldest first (ties by message
   * id); returns how many went.
   */
  pruneOlderThan(days: number, limit: number): Promise<number>;
}
