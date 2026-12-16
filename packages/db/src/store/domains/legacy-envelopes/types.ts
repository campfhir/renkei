/**
 * invariant: rows still in a retired envelope form, as the per-user-key rollout
 * sweep (packages/user-keys/scripts/rekey-chats.ts) finds and rewrites them:
 * chat and space content not yet under the resource's key, and a person's
 * memories and connector credentials not yet under their own. `notLike` is the
 * LIKE pattern of the form already moved (`renc2:%`, `uenc1:%`): a value
 * matching it is left out.
 *
 * security: every value is stored and returned sealed (or, for a pre-envelope
 * summary, as the plaintext it is); the sweep opens and re-seals.
 */

export interface LegacyEnvelopeChatRows {
  messages: { id: string; content: string }[];
  summaries: { id: string; content: string }[];
  subagentRuns: {
    id: string;
    task: string;
    instructions: string | null;
    transcript: string | null;
    report: string | null;
  }[];
}

export type LegacyEnvelopeCredentialTable =
  'mirth_instance_connections' | 'admanager_instance_connections' | 'file_share_connections';

/** invariant: only the columns given change. */
export type LegacyEnvelopeWrite =
  | {
      table: 'chat_messages' | 'chat_summaries' | 'space_memories' | 'chat_user_memories';
      id: string;
      content: string;
    }
  | {
      table: 'chat_subagent_runs';
      id: string;
      task?: string;
      instructions?: string;
      transcript?: string;
      report?: string;
    }
  | { table: 'artifacts'; id: string; extractedText: string }
  | { table: 'spaces'; id: string; instructions: string }
  /** invariant: every row of the person's in the table still holding `stored`. */
  | { table: LegacyEnvelopeCredentialTable; subject: string; stored: string; next: string }
  | {
      table: 'provider_grants';
      provider: string;
      accountId: string;
      encryptedAccessToken?: string;
      encryptedRefreshToken?: string;
    };

export interface LegacyEnvelopeStore {
  /** invariant: after `after` (null to start), by id, up to `limit`. */
  chatsPage(after: string | null, limit: number): Promise<{ id: string; ownerSubject: string }[]>;
  /** invariant: by id. */
  spaces(): Promise<{ id: string; ownerSubject: string; instructions: string | null }[]>;
  /**
   * invariant: messages, summaries and sub-agent runs not matching `notLike`
   * (task, for runs), each by id.
   */
  chatRows(chatId: string, notLike: string): Promise<LegacyEnvelopeChatRows>;
  /**
   * invariant: the files still under a chat's or space's key (key_kind,
   * key_ref) whose extracted text is set and does not match `notLike`, by id.
   */
  attachments(
    keyKind: 'chat' | 'space',
    keyRef: string,
    notLike: string
  ): Promise<{ id: string; extractedText: string }[]>;
  /** invariant: only memories not matching `notLike`, by id. */
  spaceMemories(spaceId: string, notLike: string): Promise<{ id: string; content: string }[]>;
  /** invariant: only memories not matching `notLike`, by id. */
  userMemories(notLike: string): Promise<{ id: string; ownerSubject: string; content: string }[]>;
  /** invariant: only rows not matching `notLike`, by subject (ties by the sealed value). */
  credentials(
    table: LegacyEnvelopeCredentialTable,
    notLike: string
  ): Promise<{ subject: string; encryptedCredentials: string }[]>;
  /**
   * invariant: grants with an owner where either token does not match
   * `notLike`, by provider then account id.
   */
  providerGrants(notLike: string): Promise<
    {
      provider: string;
      accountId: string;
      subject: string;
      encryptedAccessToken: string;
      encryptedRefreshToken: string;
    }[]
  >;
  /** invariant: resolves to how many rows changed. */
  reseal(write: LegacyEnvelopeWrite): Promise<number>;
}
