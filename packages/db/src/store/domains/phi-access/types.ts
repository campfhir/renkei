/** security: a row of the PHI access trail (migration 141) holds identifiers and hashes, never content. */
export interface PhiAccessEventRecord {
  id: string;
  subject: string;
  agentId: string | null;
  runId: string | null;
  connector: string;
  instanceId: string | null;
  action: string;
  toolName: string;
  channelId: string | null;
  messageId: string | null;
  documentId: string | null;
  pathHash: string | null;
  createdAt: Date;
}

export type NewPhiAccessEvent = Omit<PhiAccessEventRecord, 'id' | 'createdAt'>;

/** invariant: the trail is append-only; a trigger on `phi_access_events` refuses UPDATE and DELETE. */
export interface PhiAccessStore {
  record(event: NewPhiAccessEvent): Promise<void>;
  /**
   * invariant: newest first (ties by id, descending), at most `limit`.
   * `before` keeps rows created strictly before it.
   */
  list(options: {
    subject?: string;
    limit: number;
    before?: Date;
  }): Promise<PhiAccessEventRecord[]>;
}
