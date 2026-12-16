/**
 * security: only a token's SHA-256 digest is ever stored.
 *
 * why: the tokens hang off one synthetic OAuth client because
 * oauth_access_tokens.client_id is a foreign key.
 */

export interface RunTokenRecord {
  tokenHash: string;
  clientId: string;
  subject: string;
  application: string;
  agentId: string | null;
  scope: string | null;
  roles: string[];
  toolNames: string[] | null;
  /**
   * invariant: the sandbox scratch space a chat turn's token stages in (migration 169); null otherwise.
   */
  sandboxScope: string | null;
  /**
   * security: the only servers and orgs the token may reach, by connector key (migration 215); null = every one.
   */
  connectorInstances: string[] | null;
  /**
   * invariant: who the task is for when that is not `subject`, the bot's owner (migration 232); null otherwise.
   */
  askedBy: string | null;
  expiresAt: Date;
}

export type NewRunToken = Omit<
  RunTokenRecord,
  'roles' | 'sandboxScope' | 'connectorInstances' | 'askedBy'
> & {
  roles?: string[];
  sandboxScope?: string | null;
  connectorInstances?: string[] | null;
  askedBy?: string | null;
};

export interface RunTokenStore {
  /** invariant: an existing client is left as it is. */
  ensureClient(client: { clientId: string; clientName: string; secretHash: string }): Promise<void>;
  /**
   * invariant: `roles` omitted stores the column default (none);
   * `sandboxScope`, `connectorInstances` or `askedBy` omitted stores null.
   */
  insert(token: NewRunToken): Promise<void>;

  delete(tokenHash: string): Promise<number>;

  find(tokenHash: string): Promise<RunTokenRecord | null>;
}
