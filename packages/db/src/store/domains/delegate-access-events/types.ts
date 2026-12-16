/**
 * invariant: append-only: who called which sensitive op, about what, and how
 * it ended.
 *
 * security: subjects arrive already hashed.
 */
export interface DelegateAccessEventInput {
  caller: string;
  op: string;
  subjectHash: string | null;
  target: string | null;
  outcome: string;
  status: number;
}

export interface DelegateAccessEventRecord extends DelegateAccessEventInput {
  id: string;
  createdAt: Date;
}

export interface DelegateAccessEventStore {
  record(event: DelegateAccessEventInput): Promise<void>;
  /** invariant: newest first (ties by id, descending). */
  recent(limit: number): Promise<DelegateAccessEventRecord[]>;
}
