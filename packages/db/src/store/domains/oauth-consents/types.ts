export interface OAuthClientRecord {
  clientId: string;
  clientName: string | null;
  redirectUris: string[];
  createdAt: Date;
}

export interface ConsentRequestRecord {
  id: string;
  clientId: string;
  sessionId: string;
  subject: string;
  redirectUri: string;
  state: string;
  scope: string | null;
  codeChallenge: string;
  codeChallengeMethod: string;
  expiresAt: Date;
}

export interface ConsentRequestView extends ConsentRequestRecord {
  clientName: string | null;
  clientCreatedAt: Date;
}

/** security: only the digest of a dynamically registered client's secret (RFC 7591) is kept. */
export interface NewOAuthClient {
  clientId: string;
  clientSecretHash: string;
  clientName: string | null;
  redirectUris: string[];
  responseTypes: string[];
  grantTypes: string[];
}

export interface NewAuthorizationCode {
  code: string;
  clientId: string;
  subject: string;
  scope: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  roles: string[];
  expiresAt: Date;
}

/**
 * invariant: request ids arrive from forms and URLs; a malformed one is
 * refused (22P02), as Postgres does.
 */
export interface OAuthConsentStore {
  getClient(clientId: string): Promise<OAuthClientRecord | null>;

  sweepExpired(now: Date): Promise<number>;
  /** invariant: the request's client and session must exist (23503 otherwise). */
  createRequest(request: ConsentRequestRecord): Promise<void>;
  /** invariant: a pending request is returned expired or not. */
  getRequest(id: string): Promise<ConsentRequestView | null>;
  /** invariant: a request is spent on the first answer, whatever it is. */
  takeRequest(id: string): Promise<ConsentRequestRecord | null>;
  insertAuthorizationCode(code: NewAuthorizationCode): Promise<void>;
  /** invariant: a client id already taken is refused (23505). */
  registerClient(client: NewOAuthClient): Promise<void>;

  getClientCredentials(clientId: string): Promise<OAuthClientCredentialRecord | null>;
  /** invariant: a minted code is returned whether expired or spent. */
  getAuthorizationCode(code: string): Promise<AuthorizationCodeRecord | null>;
  /** invariant: for a code that was refused; the number is how many rows went (0 or 1). */
  deleteAuthorizationCode(code: string): Promise<number>;
  /**
   * invariant: one statement. The code is marked used at `now` and kept,
   * and of two callers one gets it and the other null (as does any caller
   * after the first).
   */
  takeAuthorizationCode(code: string, now: Date): Promise<AuthorizationCodeRecord | null>;
  /** invariant: for a code presented again after it was spent; true when the code exists. */
  markAuthorizationCodeReplayed(code: string, now: Date): Promise<boolean>;
}

export interface OAuthClientCredentialRecord {
  clientId: string;
  /** invariant: SHA-256 hex of the secret; null on a row from before digests (never matches). */
  secretHash: string | null;
}

export interface AuthorizationCodeRecord {
  code: string;
  clientId: string;
  subject: string;
  scope: string | null;
  redirectUri: string;
  codeChallenge: string | null;
  codeChallengeMethod: string | null;
  roles: string[];
  expiresAt: Date;
  /** invariant: when a token request spent it; null while it may still be exchanged. */
  usedAt: Date | null;
  /** invariant: when it was presented again after it was spent. */
  replayedAt: Date | null;
}
