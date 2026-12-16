export interface LlmModelConfigRecord {
  id: string;
  label: string;
  provider: string;
  model: string;
  baseUrl: string | null;
  settings: unknown;
  enabled: boolean;
  isDefault: boolean;
  /** security: the sealed API key blob, as stored; the caller decrypts. */
  encryptedSecrets: string;
}

export interface LlmModelConfigInput {
  label: string;
  provider: string;
  model: string;
  baseUrl: string | null;
  /** invariant: stored as jsonb. */
  settings: Record<string, unknown>;
  encryptedSecrets: string;
  enabled: boolean;
  isDefault: boolean;
}

export interface LlmModelUse {
  subject: string;
  /** invariant: their spaces (chat and code) that start their chats on it. */
  spaces: number;
  /** invariant: their chats that are set to it. */
  chats: number;
  /** invariant: their agents that are pinned to it. */
  agents: number;
}

export interface LlmModelStore {
  /** invariant: by label (ties by id). */
  list(): Promise<LlmModelConfigRecord[]>;
  get(id: string): Promise<LlmModelConfigRecord | null>;
  /**
   * invariant: made the default, it takes the default from whichever model held
   * it, in the same step. A label already in use changes nothing.
   */
  create(id: string, input: LlmModelConfigInput): Promise<'created' | 'duplicate-label'>;
  /** invariant: takes the default the same way `create` does. */
  update(
    id: string,
    input: LlmModelConfigInput
  ): Promise<'updated' | 'not-found' | 'duplicate-label'>;
  /**
   * invariant: false when there was no such model. The spaces, chats and agents
   * that named it move to `replacementId` in the same step; without one they
   * name no model, which reads as the org default.
   */
  delete(id: string, replacementId?: string | null): Promise<boolean>;
  /**
   * invariant: the owners of a space or chat set to this model or an agent
   * pinned to it, by subject.
   */
  usedBy(id: string): Promise<LlmModelUse[]>;
  /**
   * invariant: a chat model is one whose settings.apiSurface is not 'images' or
   * 'flux'. With a null id, the org default among the enabled ones (ties by
   * id); null when none answers.
   */
  findEnabledChatModel(id: string | null): Promise<LlmModelConfigRecord | null>;
  /**
   * invariant: an image model is one whose settings.apiSurface is 'images' or
   * 'flux'. With a null id, the first enabled one by label (ties by id).
   */
  findEnabledImageModel(id: string | null): Promise<LlmModelConfigRecord | null>;
}
