/**
 * invariant: expiry is the caller's rule; the store keeps and returns the
 * row as written.
 */
export interface PendingSigninRecord {
  state: string;
  nonce: string;
  /** invariant: null for a sign-in, where nobody is signed in yet. */
  subject: string | null;
  /** invariant: null for a sign-in (and pre-column Jira rows). */
  provider: string | null;
  scopes: string | null;
  /** invariant: null when the flow uses no PKCE verifier. */
  codeVerifier: string | null;
  /** invariant: set only when the provider has several connectors (a Salesforce org). */
  connectorKey: string | null;
  expiresAt: Date;
}

/** invariant: the optional fields default to null, `createdAt` to now. */
export interface PendingSigninInput {
  id: string;
  state: string;
  nonce: string;
  subject?: string | null;
  provider?: string | null;
  scopes?: string | null;
  codeVerifier?: string | null;
  connectorKey?: string | null;
  expiresAt: Date;
  createdAt?: Date;
}

export interface PendingSigninStore {
  /** invariant: a second row with the same id or state is refused (23505). */
  create(pending: PendingSigninInput): Promise<void>;
  /** invariant: the round trip is returned expired or not. */
  findByState(state: string): Promise<PendingSigninRecord | null>;
  /** invariant: a state is single use. */
  deleteByState(state: string): Promise<number>;
}
