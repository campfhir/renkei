/**
 * security: a ticket is a short-lived credential bound to one person, one
 * provider's host and one direction, for a code workspace's git through the
 * delegate. The secret is stored hashed.
 */
export interface DelegateGitTicketRecord {
  id: string;
  subject: string;
  provider: string;
  host: string;
  write: boolean;
  secretHash: string;
  expiresAt: Date;
}

export interface DelegateGitTicketStore {
  insert(ticket: DelegateGitTicketRecord): Promise<void>;
  /** invariant: found whether expired or not. */
  find(id: string): Promise<DelegateGitTicketRecord | null>;
  deleteExpired(before: Date): Promise<number>;
}
