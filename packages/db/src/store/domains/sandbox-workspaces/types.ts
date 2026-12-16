/**
 * invariant: the checkout's bytes live on the worker's volume; this is the
 * row that describes it. Lifetimes (`expiresAt`) are the caller's to compute.
 *
 * security: every per-caller read and write names the subject. The sweep's
 * walks (expiry, a worktree's base, a base's worktrees) are the reads by id
 * alone.
 */

export interface SandboxWorkspaceRecord {
  id: string;
  subject: string;
  provider: string;
  repoFullName: string;
  branch: string;
  storageKey: string;
  parentId: string | null;
  /** invariant: as stored: 'cloning', 'ready' or 'failed'. */
  status: string;
  error: string | null;
  sizeBytes: number;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
}

export interface SandboxWorkspaceStore {
  insert(workspace: {
    id: string;
    subject: string;
    provider: string;
    repoFullName: string;
    branch: string;
    storageKey: string;
    parentId: string | null;
    status: string;
    expiresAt: Date;
  }): Promise<SandboxWorkspaceRecord>;
  /** invariant: newest first, ties by id. */
  list(subject: string): Promise<SandboxWorkspaceRecord[]>;
  /** invariant: `worktrees` false counts base clones, true counts worktrees. */
  count(subject: string, worktrees: boolean): Promise<number>;
  get(subject: string, id: string): Promise<SandboxWorkspaceRecord | null>;
  /** invariant: the error is replaced (null clears it); size and branch change only when given. */
  setStatus(
    id: string,
    status: string,
    change: { error: string | null; sizeBytes?: number; branch?: string }
  ): Promise<void>;
  /** invariant: oldest first, ties by id. */
  listWorktrees(subject: string, parentId: string): Promise<SandboxWorkspaceRecord[]>;
  /**
   * invariant: the workspace's base clone, if it has one, gets `expiresAt` as
   * well. Size and branch change only when given.
   */
  touch(
    id: string,
    change: { lastUsedAt: Date; expiresAt: Date; sizeBytes?: number; branch?: string }
  ): Promise<void>;

  delete(subject: string, id: string): Promise<SandboxWorkspaceRecord | null>;
  /** invariant: soonest expiring first, ties by id. */
  listExpired(before: Date, limit: number): Promise<SandboxWorkspaceRecord[]>;
  deleteById(id: string): Promise<void>;
  /** security: by id alone, for the sweep's lookup of a worktree's base. */
  getById(id: string): Promise<SandboxWorkspaceRecord | null>;
  /** invariant: oldest first, ties by id. */
  listWorktreesOf(parentId: string): Promise<SandboxWorkspaceRecord[]>;
}
