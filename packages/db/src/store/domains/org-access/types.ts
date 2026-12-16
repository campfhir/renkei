/**
 * invariant: this is the operator's view and the operator's revoke, as the
 * admin console reads it. Grants carry no tokens, and per-person grant
 * management (connect, refresh) is not here.
 */

/** security: credentials are left out. */
export interface GrantSummary {
  provider: string;
  accountId: string;
  /** invariant: null for a grant from before per-person ownership. */
  subject: string | null;
  displayName: string;
  expiresAt: Date;
  /** example: an Atlassian grant's cloud id and site URL. */
  metadata: unknown;
  createdAt: Date;
}

export interface ContentWatchSummary {
  provider: string;
  scopeType: string;
  scopeLabel: string | null;
  scopeKey: string;
  enabled: boolean;
  syncStatus: string;
}

export interface OrgAccessStore {
  /** invariant: by provider then account id. */
  listGrants(): Promise<GrantSummary[]>;
  /** invariant: by provider then account id. */
  listGrantsOfProviders(providers: string[]): Promise<GrantSummary[]>;
  /** invariant: by provider then account id. */
  grantsForAccounts(accountIds: string[]): Promise<GrantSummary[]>;
  /**
   * invariant: first by provider then account id.
   *
   * why: it gives a name for someone who never signed in.
   */
  firstGrantOf(subject: string): Promise<GrantSummary | null>;
  /**
   * invariant: one step. The grant goes and, when it names a subject, so
   * does every MCP access and refresh token of that subject. Null when
   * there was no such grant (nothing changes).
   */
  revokeGrant(provider: string, accountId: string): Promise<GrantSummary | null>;
  /** invariant: by subject. */
  listKeyHolders(): Promise<{ subject: string; mode: string }[]>;
  /** invariant: by provider then id. */
  listContentWatches(): Promise<ContentWatchSummary[]>;
}
