/**
 * security: the store keeps the blob as sealed text; only the worker's
 * in-memory vault can open it. Every per-caller read and write names the
 * subject; the sweep's expiry walk is the read across callers.
 */

export interface SandboxSecretRecord {
  id: string;
  subject: string;
  name: string;
  fields: string[];
  hosts: string[];
  sealed: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
}

export interface SandboxSecretStore {
  insert(
    secret: Omit<SandboxSecretRecord, 'createdAt' | 'lastUsedAt'>
  ): Promise<SandboxSecretRecord>;
  /** invariant: by name. */
  list(subject: string): Promise<SandboxSecretRecord[]>;
  count(subject: string): Promise<number>;
  get(subject: string, id: string): Promise<SandboxSecretRecord | null>;
  getByName(subject: string, name: string): Promise<SandboxSecretRecord | null>;

  touchUsed(id: string, at: Date): Promise<void>;

  delete(subject: string, id: string): Promise<{ id: string; name: string } | null>;
  /** invariant: soonest expiring first, ties by id. */
  listExpiredIds(before: Date, limit: number): Promise<string[]>;
  deleteById(id: string): Promise<void>;
  /**
   * invariant: the distinct subjects, in order; ids with no row count for nothing.
   *
   * why: for a caller that holds only an id and must know whose it is before
   * acting on it.
   */
  subjectsOf(ids: string[]): Promise<string[]>;
}
