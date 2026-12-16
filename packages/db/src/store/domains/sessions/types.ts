/** invariant: a session is an opaque id naming a subject and its roles. */
export interface SessionRecord {
  id: string;
  subject: string;
  roles: string[];
  expiresAt: Date;
  /** invariant: when the person signed in: the session row's creation time. */
  createdAt: Date;
  lastUsedAt: Date;
}

export interface SessionStore {
  create(session: { id: string; subject: string; roles: string[]; expiresAt: Date }): Promise<void>;
  /**
   * invariant: null only when no such session exists. Expiry is the caller's rule, not the store's.
   */
  find(id: string): Promise<SessionRecord | null>;
  /** invariant: unknown ids are ignored. */
  touch(id: string, at: Date): Promise<void>;
  delete(id: string): Promise<void>;
  /** invariant: by subject. Subjects with no session are absent. */
  lastUsedBySubject(): Promise<{ subject: string; lastUsedAt: Date }[]>;

  lastUsedOf(subject: string): Promise<Date | null>;
  /** invariant: the most recently used session decides, ties by id; null when they hold none. */
  latestRolesOf(subject: string): Promise<string[] | null>;

  deleteForSubject(subject: string): Promise<number>;
  /**
   * invariant: browser sessions and MCP access and refresh tokens all go in
   * one step.
   */
  revokeAll(
    subject: string
  ): Promise<{ sessions: number; accessTokens: number; refreshTokens: number }>;
}
