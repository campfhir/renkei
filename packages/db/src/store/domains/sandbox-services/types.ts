/**
 * security: every per-caller read names the subject. Updates by id are the
 * worker's own bookkeeping, and the sweep's walks read across callers.
 *
 * invariant: lifetimes are the caller's to compute.
 */

export interface SandboxServiceRecord {
  id: string;
  subject: string;
  name: string;
  image: string;
  containerId: string | null;
  /** invariant: as stored: 'starting', 'running', 'stopped', 'failed' or 'gone'. */
  status: string;
  error: string | null;
  host: string | null;
  ports: number[];
  exports: Record<string, string>;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

export interface SandboxServiceStore {
  /** invariant: starts 'starting'. */
  insert(service: {
    id: string;
    subject: string;
    name: string;
    image: string;
    exports: Record<string, string>;
    expiresAt: Date;
  }): Promise<SandboxServiceRecord>;
  /** invariant: by name. */
  list(subject: string): Promise<SandboxServiceRecord[]>;
  getByName(subject: string, name: string): Promise<SandboxServiceRecord | null>;
  /** invariant: fields not given stay. */
  update(
    id: string,
    change: {
      status?: string;
      error?: string | null;
      containerId?: string | null;
      host?: string | null;
      ports?: number[];
    }
  ): Promise<void>;

  touch(ids: string[], change: { lastUsedAt: Date; expiresAt: Date }): Promise<void>;
  deleteById(id: string): Promise<void>;
  /** invariant: soonest expiring first, ties by id. */
  listExpired(before: Date, limit: number): Promise<SandboxServiceRecord[]>;
  /** invariant: sorted. */
  listClaimedContainerIds(): Promise<string[]>;
  /**
   * invariant: the distinct subjects, in order; ids with no row count for nothing.
   *
   * why: for a caller that holds only an id and must know whose it is before
   * acting on it.
   */
  subjectsOf(ids: string[]): Promise<string[]>;
}
