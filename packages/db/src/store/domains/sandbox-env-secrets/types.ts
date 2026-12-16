/**
 * invariant: one sealed value per (subject, name). Sealing and opening are
 * the sandbox worker's; the store keeps the sealed text as given.
 *
 * security: every read and write names the subject, except the use stamp by
 * row id.
 */

/** security: a listing shows the name and when, never the value. */
export interface SandboxEnvSecretRecord {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
}

export interface SandboxEnvSecretStore {
  /**
   * invariant: a name already held gets the new sealed value and `updatedAt`;
   * any other is a new row with `id`.
   */
  upsert(secret: {
    id: string;
    subject: string;
    name: string;
    sealed: string;
    updatedAt: Date;
  }): Promise<SandboxEnvSecretRecord>;
  /** invariant: by name. */
  list(subject: string): Promise<SandboxEnvSecretRecord[]>;
  count(subject: string): Promise<number>;
  has(subject: string, name: string): Promise<boolean>;
  /** invariant: by name. The worker opens them at exec time. */
  listSealed(subject: string): Promise<{ id: string; name: string; sealed: string }[]>;

  touchUsed(ids: string[], at: Date): Promise<void>;

  delete(subject: string, name: string): Promise<{ id: string; name: string } | null>;
  /**
   * invariant: the distinct subjects, in order; ids with no row count for nothing.
   *
   * why: for a caller that holds only an id and must know whose it is before
   * acting on it.
   */
  subjectsOf(ids: string[]): Promise<string[]>;
}
