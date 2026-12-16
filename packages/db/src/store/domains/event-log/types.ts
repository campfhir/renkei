export interface EventLogRecord {
  id: string;
  source: string;
  type: string;
  /** invariant: the queue status; dead letters report 'failed'. */
  status: string;
  attempts: number;
  /** invariant: the payload as stored; the caller reads only owner hints from it. */
  payload: unknown;
  createdAt: Date;
}

export interface EventLogStore {
  /** invariant: newest first, ties by id descending. */
  listRecent(limit: number): Promise<EventLogRecord[]>;
  /** invariant: newest first, ties by id descending; status is 'failed'. */
  listRecentDeadLetters(limit: number): Promise<EventLogRecord[]>;
}
