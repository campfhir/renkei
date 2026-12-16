/**
 * vendor: Fabric may hand back a notebook's or a data pipeline's definition
 * as a long-running operation to poll.
 *
 * invariant: an operation is owned by the person who asked. `nextPollAt` is
 * when Fabric said to look again and, once a poller claims the row, its
 * lease.
 */

export type FabricOperationKind = 'notebook-definition' | 'pipeline-definition';
export type FabricOperationStatus = 'running' | 'succeeded' | 'failed';

/** invariant: `text` for UTF-8 content, else `base64`. */
export interface FabricDefinitionPart {
  path: string;
  text?: string;
  base64?: string;
}

export interface FabricOperationResult {
  format: string | null;
  parts: FabricDefinitionPart[];
}

export interface FabricOperationRecord {
  id: string;
  subject: string;
  kind: FabricOperationKind;
  workspaceId: string;
  workspaceName: string;
  itemId: string;
  itemName: string;
  format: string | null;
  status: FabricOperationStatus;
  /** vendor: Fabric's own operation id (x-ms-operation-id); null when it answered at once. */
  operationId: string | null;
  percentComplete: number | null;
  result: FabricOperationResult | null;
  error: string | null;
  nextPollAt: Date | null;
  watchedAt: Date | null;
  notifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export type FabricOperationInsert = Pick<
  FabricOperationRecord,
  | 'id'
  | 'subject'
  | 'kind'
  | 'workspaceId'
  | 'workspaceName'
  | 'itemId'
  | 'itemName'
  | 'format'
  | 'status'
  | 'operationId'
  | 'percentComplete'
  | 'result'
  | 'error'
  | 'nextPollAt'
  | 'finishedAt'
> & { createdAt: Date };

export interface FabricOperationStore {
  insert(operation: FabricOperationInsert): Promise<FabricOperationRecord>;
  /** invariant: null when it is not theirs or does not exist. */
  find(subject: string, id: string): Promise<FabricOperationRecord | null>;
  /** invariant: newest first (ties by id, descending). */
  list(subject: string, options: { limit: number }): Promise<FabricOperationRecord[]>;
  /**
   * invariant: only a running operation that is due (`nextPollAt` null or not
   * after `now`); its `nextPollAt` becomes `leaseUntil`. Null when it is not
   * running, not due, or another poller holds it.
   */
  claim(id: string, now: Date, leaseUntil: Date): Promise<FabricOperationRecord | null>;
  /**
   * invariant: only running operations that are due and that no browser has
   * watched since `unwatchedSince` (a watched one is polled by its own
   * stream). Oldest due first (ties by id), at most `limit`; returned by id.
   */
  claimDue(options: {
    now: Date;
    leaseUntil: Date;
    unwatchedSince: Date;
    limit: number;
  }): Promise<FabricOperationRecord[]>;
  /** invariant: null when it is no longer running. */
  progress(
    id: string,
    patch: { percentComplete: number | null; nextPollAt: Date; operationId?: string | null },
    at: Date
  ): Promise<FabricOperationRecord | null>;
  /**
   * invariant: only the call that makes the transition gets the row back; a
   * second finisher (or a finished row) gets null.
   */
  finish(
    id: string,
    outcome: {
      status: 'succeeded' | 'failed';
      result: FabricOperationResult | null;
      error: string | null;
    },
    at: Date
  ): Promise<FabricOperationRecord | null>;

  markWatched(subject: string, id: string, at: Date): Promise<void>;
  /** invariant: true only for the first call. */
  markNotified(id: string, at: Date): Promise<boolean>;
  /** invariant: goes by when an operation finished; returns how many went. */
  deleteFinishedBefore(before: Date): Promise<number>;
}
