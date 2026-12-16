/**
 * invariant: one archive per scope (migration 181), kept in the blob store
 * for the next sandbox the scope gets. Written by the orchestrator alone.
 */
export interface SandboxArchiveRecord {
  /** invariant: the scope the archive is of. */
  routeKey: string;

  sandboxId: string;

  blobKey: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface SandboxArchiveStore {
  get(routeKey: string): Promise<SandboxArchiveRecord | null>;
  /**
   * invariant: replaces any archive the scope had and answers the one it
   * replaced, or null. That one's blob is the caller's to delete.
   */
  put(archive: SandboxArchiveRecord): Promise<SandboxArchiveRecord | null>;
  /** invariant: answers the archive that was there, or null. */
  remove(routeKey: string): Promise<SandboxArchiveRecord | null>;
  /** invariant: made strictly before `before`; oldest first, then by scope. */
  listOlderThan(before: Date, limit: number): Promise<SandboxArchiveRecord[]>;
}
