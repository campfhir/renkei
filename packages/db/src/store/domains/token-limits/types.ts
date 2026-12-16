/**
 * invariant: the store holds what an operator decides about one person's
 * token limits (migration 175): who is exempt, and the boosts granted for
 * the week or month in progress. It also answers what a person has spent of
 * the token ledger since an instant (`llm_calls`: their chats, their
 * agents' runs and every other model call made as them, the unmetered
 * purposes aside). The limits are organization settings; putting the three
 * together is @renkei/settings'.
 */

export type TokenLimitPeriod = 'week' | 'month';

/**
 * why: a Home briefing is written for a person without their asking, so it
 * is recorded (the usage pages show it under its own purpose) and left out
 * of what they spent.
 */
export const UNMETERED_PURPOSES: readonly string[] = ['briefing'];

export interface TokenLimitExemptionRecord {
  subject: string;
  setBy: string;
  createdAt: Date;
}

/** invariant: `expiresAt` is the end of the period the boost was granted in. */
export interface TokenLimitBoostRecord {
  id: string;
  subject: string;
  period: TokenLimitPeriod;
  tokens: number;
  expiresAt: Date;
  grantedBy: string;
  note: string | null;
  createdAt: Date;
}

export type NewTokenLimitBoost = Omit<TokenLimitBoostRecord, 'createdAt'>;

/** invariant: tokens are input plus output; `llmModelId` is null for calls that named no model. */
export interface ModelSpend {
  llmModelId: string | null;
  tokens: number;
}

export interface SubjectSpendSince {
  subject: string;
  tokens: number;
}

export interface TokenLimitStore {
  /** invariant: by model id, the null model last. */
  spentSince(subject: string, since: Date): Promise<ModelSpend[]>;
  /** invariant: by subject. */
  spentBySubjectSince(since: Date): Promise<SubjectSpendSince[]>;
  /** invariant: by subject. */
  listExempt(): Promise<TokenLimitExemptionRecord[]>;
  isExempt(subject: string): Promise<boolean>;
  /** invariant: saying it twice changes nothing. */
  setExempt(subject: string, exempt: boolean, setBy: string): Promise<void>;
  /** invariant: the id is the caller's; the grant is dated now. */
  grantBoost(boost: NewTokenLimitBoost): Promise<void>;
  /**
   * invariant: running means `expiresAt` is after `now`. Oldest grant first,
   * ties by id.
   */
  activeBoosts(now: Date, subject?: string): Promise<TokenLimitBoostRecord[]>;
  /** invariant: false when there is none with this id. */
  revokeBoost(id: string): Promise<boolean>;
}
