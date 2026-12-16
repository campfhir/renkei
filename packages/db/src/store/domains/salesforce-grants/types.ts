/** security: a grant's plain columns, never its tokens. */
export interface SalesforceGrantSummary {
  providerAccountId: string;
  displayName: string;
  /** invariant: parsed JSON, unread. */
  metadata: unknown;
  requestedScopes: string[];
}

/** security: read from provider_grants without opening a token. */
export interface SalesforceGrantStore {
  /** invariant: by account id. */
  listConnections(subject: string, provider: string): Promise<SalesforceGrantSummary[]>;
}
