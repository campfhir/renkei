/**
 * invariant: a rule's registry credential is kept as the sealed text the
 * sandbox worker hands in; sealing and opening are the worker's. A pattern is
 * unique: writing a second rule for one fails with 23505, which callers turn
 * into their own "already exists".
 */

export interface CodeServiceImageRuleRecord {
  id: string;
  pattern: string;
  note: string | null;
  registryUsername: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CodeServiceImageRuleMatch {
  id: string;
  pattern: string;
  registryUsername: string | null;
  registrySealed: string | null;
}

export interface CodeServiceImageRuleStore {
  /** invariant: by pattern. */
  list(): Promise<CodeServiceImageRuleRecord[]>;
  count(): Promise<number>;
  /** invariant: by pattern. */
  listForMatching(): Promise<CodeServiceImageRuleMatch[]>;
  /** invariant: `id` is generated unless given. */
  insert(rule: {
    id?: string;
    pattern: string;
    note: string | null;
    registryUsername: string | null;
    registrySealed: string | null;
  }): Promise<CodeServiceImageRuleRecord>;
  /**
   * invariant: the credential changes only when `credential` is given: a pair
   * replaces it, null clears it. Null when there is no such rule.
   */
  update(rule: {
    id: string;
    pattern: string;
    note: string | null;
    updatedAt: Date;
    credential?: { registryUsername: string; registrySealed: string } | null;
  }): Promise<CodeServiceImageRuleRecord | null>;

  delete(id: string): Promise<boolean>;
  /** invariant: adds only the rules whose pattern is missing; returns how many were added. */
  insertMissing(rules: { pattern: string; note: string | null }[]): Promise<number>;
}
