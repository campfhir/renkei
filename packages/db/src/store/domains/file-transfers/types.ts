/**
 * Transfers (file_transfers): a stored file on its way somewhere else in
 * the background, from the start a person or a tool makes to its end
 * (docs/streaming-uploads-design.md). The row says what is moving, where
 * to and how far it has got; the worker that moves it (apps/worker) and
 * the routes that start, pause and cancel it (apps/web/lib/transfers)
 * decide who may and when.
 */

/** `queued`, `running`, `paused`, `done`, `failed` or `cancelled`. */
export type FileTransferStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export interface FileTransferRecord {
  id: string;
  ownerSubject: string;
  artifactId: string;
  /**
   * What kind of place it is going: `workspace` (a code project's
   * checkout), `fileshare` (a network share) or `drive` (a OneDrive or
   * SharePoint folder).
   */
  destinationKind: string;
  /** Where, in the shape its kind gives it. */
  destination: Record<string, unknown>;
  filename: string;
  sizeBytes: number;
  /** The worker's last note of how far it got. */
  offsetBytes: number;
  status: string;
  /** Why it paused or failed, in words for the person; null otherwise. */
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
  /** A new transfer, `queued` at offset 0. Rejects on a duplicate id (23505). */
  create(input: NewFileTransferRecord): Promise<void>;
  get(transferId: string): Promise<FileTransferRecord | null>;
  /** One person's transfers, the newest first (ties by id), up to `limit`. */
  listByOwner(ownerSubject: string, limit: number): Promise<FileTransferRecord[]>;
  /**
   * Unfinished transfers (`queued`, `running` or `paused`) nothing has
   * touched since `before`, the longest idle first (ties by id), up to
   * `limit`: what the expiry sweep cancels.
   */
  listIdle(before: Date, limit: number): Promise<FileTransferRecord[]>;
  /**
   * Notes that a `queued` or `running` transfer has reached
   * `offsetBytes`, and that it is running. False when it is not there or
   * is in any other state: the worker's cue to stop.
   */
  progress(transferId: string, offsetBytes: number): Promise<boolean>;
  /**
   * Replaces where a transfer is going, which is also where its mover
   * keeps what it must find again at the next piece (an upload session
   * the destination opened). False when it is not there.
   */
  setDestination(transferId: string, destination: Record<string, unknown>): Promise<boolean>;
  /**
   * Moves a transfer that is in one of `from` to `status`, with why
   * (`reason`, null to clear it). `done`, `failed` and `cancelled` stamp
   * its finish. One caller wins: null when it is not there or not in
   * one of `from`.
   */
  transition(
    transferId: string,
    from: readonly FileTransferStatus[],
    status: FileTransferStatus,
    reason: string | null
  ): Promise<FileTransferRecord | null>;
}
