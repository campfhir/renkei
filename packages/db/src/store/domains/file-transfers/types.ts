/**
 * invariant: a row of file_transfers says what is moving, where to and how far
 * it has got (docs/streaming-uploads-design.md). Who may start, pause or cancel
 * it, and when, is decided by the worker that moves it (apps/worker) and the
 * routes (apps/web/lib/transfers), not here.
 */

export type FileTransferStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export interface FileTransferRecord {
  id: string;
  ownerSubject: string;
  artifactId: string;
  /**
   * invariant: `workspace` (a code space's checkout), `fileshare` (a network
   * share) or `drive` (a OneDrive or SharePoint folder).
   */
  destinationKind: string;
  /** invariant: its shape is the one `destinationKind` gives it. */
  destination: Record<string, unknown>;
  filename: string;
  sizeBytes: number;
  /** invariant: the worker's last note of how far it got. */
  offsetBytes: number;
  status: string;
  /** invariant: why it paused or failed, in words for the person; null otherwise. */
  reason: string | null;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
}

export interface NewFileTransferRecord {
  id: string;
  ownerSubject: string;
  artifactId: string;
  destinationKind: string;
  destination: Record<string, unknown>;
  filename: string;
  sizeBytes: number;
}

export interface FileTransferStore {
  /** invariant: starts `queued` at offset 0; rejects on a duplicate id (23505). */
  create(input: NewFileTransferRecord): Promise<void>;
  get(transferId: string): Promise<FileTransferRecord | null>;
  /** invariant: newest first (ties by id), up to `limit`. */
  listByOwner(ownerSubject: string, limit: number): Promise<FileTransferRecord[]>;
  /**
   * invariant: unfinished transfers (`queued`, `running` or `paused`) nothing
   * has touched since `before`, the longest idle first (ties by id), up to
   * `limit`. These are what the expiry sweep cancels.
   */
  listIdle(before: Date, limit: number): Promise<FileTransferRecord[]>;
  /**
   * invariant: only a `queued` or `running` transfer takes the offset, and it
   * is then `running`. False when it is not there or is in any other state: the
   * worker's cue to stop.
   */
  progress(transferId: string, offsetBytes: number): Promise<boolean>;
  /**
   * invariant: the destination is also where the mover keeps what it must find
   * again at the next piece (an upload session the destination opened). False
   * when the transfer is not there.
   */
  setDestination(transferId: string, destination: Record<string, unknown>): Promise<boolean>;
  /**
   * invariant: only a transfer in one of `from` moves, and one caller wins:
   * null when it is not there or not in one of `from`. `done`, `failed` and
   * `cancelled` stamp its finish; a null `reason` clears it.
   */
  transition(
    transferId: string,
    from: readonly FileTransferStatus[],
    status: FileTransferStatus,
    reason: string | null
  ): Promise<FileTransferRecord | null>;
}
