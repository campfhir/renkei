/**
 * invariant: bytes live on the worker's disk; this is only the row. A scope
 * is `chat:<id>`, `space:<id>`, or '' for the person's own scratch space
 * (migration 169).
 *
 * security: every per-caller read names the subject and the scope it was
 * staged from. A batch's quota pool (`batchId`) is the one aggregate keyed
 * otherwise, and the sweep's expiry walk the one read across callers.
 */

export interface SandboxFileRecord {
  id: string;
  subject: string;
  scope: string;
  filename: string;
  contentType: string | null;
  sizeBytes: number;
  storageKey: string;
  source: string;
  batchId: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export interface SandboxFileStore {
  insert(file: Omit<SandboxFileRecord, 'createdAt'>): Promise<SandboxFileRecord>;
  /**
   * invariant: newest first, ties by id. With `batchId`, that batch's files
   * instead, from whichever scope started it.
   */
  list(subject: string, scope: string, batchId?: string): Promise<SandboxFileRecord[]>;

  countForSubject(subject: string): Promise<number>;
  /** invariant: 0 with none. */
  totalBytesForSubject(subject: string): Promise<number>;
  /** invariant: counted whoever staged them. */
  countForBatch(batchId: string): Promise<number>;
  /** invariant: 0 with none. */
  totalBytesForBatch(batchId: string): Promise<number>;
  /**
   * invariant: found in `scope`, or in any batch of the subject's, which the
   * batch's id already names.
   */
  get(subject: string, scope: string, id: string): Promise<SandboxFileRecord | null>;
  /** invariant: deletes only a file `get` would return. */
  delete(subject: string, scope: string, id: string): Promise<SandboxFileRecord | null>;
  /** invariant: soonest expiring first, ties by id. */
  listExpired(before: Date, limit: number): Promise<SandboxFileRecord[]>;
  /** security: by id alone, for the sweep. */
  deleteById(id: string): Promise<void>;
  /**
   * invariant: the distinct subjects, in order; ids with no row count for nothing.
   *
   * why: for a caller that holds only an id and must know whose it is before
   * acting on it.
   */
  subjectsOf(ids: string[]): Promise<string[]>;
}
