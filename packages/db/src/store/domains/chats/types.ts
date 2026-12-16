/**
 * invariant: ownership is structural: every owner-scoped write names the owner.
 *
 * why: who else may read a chat is apps/web/lib/chat/access.ts's decision, not
 * the store's.
 */

export interface ChatRecord {
  id: string;
  ownerSubject: string;
  spaceId: string | null;
  /** invariant: the project the chat is about (asking its assistant); null for none. */
  projectId: string | null;
  title: string | null;
  llmModelId: string | null;
  /** invariant: the stored JSON, unparsed; the caller validates it. */
  toolConfig: unknown;
  /**
   * invariant: the owner's per-chat tool answers from the permission card,
   * stored JSON unparsed (apps/web/lib/chat/chat-permissions.ts reads it); null
   * when there are none.
   */
  toolPermissions: unknown;
  thinkingEnabled: boolean;
  autoMode: boolean;
  autoTitleAsked: boolean;
  /**
   * invariant: a temporary chat has no memories, and is deleted (not archived)
   * after a day without activity.
   */
  temporary: boolean;
  workspaceId: string | null;
  lastMessageAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewChat {
  ownerSubject: string;
  spaceId: string | null;
  /** invariant: default null. */
  projectId?: string | null;
  llmModelId: string | null;
  /** invariant: JSON-serializable, or null. */
  toolConfig: unknown;
  thinkingEnabled: boolean;
  autoMode: boolean;
  /** invariant: default false. */
  temporary?: boolean;
}

/** invariant: absent fields stay. `archived` sets or clears archived_at (now). */
export interface ChatRecordPatch {
  title?: string | null;
  llmModelId?: string | null;
  toolConfig?: unknown;
  thinkingEnabled?: boolean;
  autoMode?: boolean;
  /** invariant: the caller allows this only while the chat is empty. */
  temporary?: boolean;
  archived?: boolean;
}

export interface ChatStore {
  get(chatId: string): Promise<ChatRecord | null>;
  /**
   * invariant: most recently touched first, ties by id. Archived ones only with
   * `includeArchived`; `since` (inclusive) and `before` (exclusive) bound
   * `updatedAt`.
   */
  listOwned(
    ownerSubject: string,
    options: { includeArchived?: boolean; since?: Date; before?: Date; limit: number }
  ): Promise<ChatRecord[]>;
  /** invariant: unarchived only, most recently touched first, ties by id. */
  listOwnedInSpace(ownerSubject: string, spaceId: string, limit: number): Promise<ChatRecord[]>;
  /** invariant: unarchived only, most recently touched first, ties by id. */
  listInProject(projectId: string, limit: number): Promise<ChatRecord[]>;
  /** invariant: counts only a chat with a message, touched before `before`. */
  hasOwnedBefore(ownerSubject: string, before: Date): Promise<boolean>;
  /**
   * invariant: unarchived only, most recently touched first, ties by id;
   * `since` bounds `updatedAt`, inclusive.
   */
  listInSpaces(
    spaceIds: string[],
    options: { excludeOwner: string | null; since?: Date; limit: number }
  ): Promise<ChatRecord[]>;
  /** invariant: unknown ids are left out; most recently touched first, ties by id. */
  listByIds(chatIds: string[]): Promise<ChatRecord[]>;
  create(chat: NewChat): Promise<string>;
  /** invariant: bumps `updatedAt`; false when it is not theirs or not there. */
  update(ownerSubject: string, chatId: string, patch: ChatRecordPatch): Promise<boolean>;
  /** invariant: null takes it out of any space; bumps `updatedAt`. */
  move(ownerSubject: string, chatId: string, spaceId: string | null): Promise<boolean>;
  /** invariant: its rows cascade; false when it is not theirs. */
  delete(ownerSubject: string, chatId: string): Promise<boolean>;
  /**
   * invariant: last message and update become now; the title is set only while
   * it has none, the model only when given.
   */
  touch(
    chatId: string,
    input: { titleIfMissing?: string; llmModelId?: string | null }
  ): Promise<void>;
  /**
   * invariant: sets the auto-title flag only if unset; answers the title as it
   * stood when this call set it, else null.
   */
  claimAutoTitle(chatId: string): Promise<{ placeholder: string | null } | null>;
  /**
   * invariant: renames only while the title is still `expected` (null:
   * untitled); returns whether it changed.
   */
  renameIfTitledAs(chatId: string, expected: string | null, title: string): Promise<boolean>;
  /** invariant: in tokens, as the chat's last turn measured it, or null. */
  getRequestOverhead(chatId: string): Promise<number | null>;
  setRequestOverhead(chatId: string, tokens: number): Promise<void>;
  /** invariant: the chat's worktree on the sandbox worker. */
  setWorkspace(chatId: string, workspaceId: string | null): Promise<void>;
  /**
   * invariant: `value` is JSON-serializable; null clears.
   *
   * why: leaves `updatedAt` alone, because answering a card is not activity
   * that should reorder the person's chat list.
   */
  setToolPermissions(chatId: string, value: unknown): Promise<void>;

  /**
   * invariant: anyone's chats, but only those never written in (no last
   * message), created before `createdBefore`, that hold no message and no
   * attachment. Returns their ids, sorted.
   */
  deleteAbandoned(createdBefore: Date): Promise<string[]>;
  /**
   * invariant: only unarchived chats last updated before `updatedBefore` that
   * have no running turn. Returns their ids, sorted.
   */
  archiveIdle(ownerSubject: string, updatedBefore: Date): Promise<string[]>;
  /** invariant: anyone's; only those with no running turn; oldest first, ties by id. */
  listTemporaryIdleIds(before: Date, limit: number): Promise<string[]>;
  /** invariant: anyone's; oldest first, ties by id. */
  listIdsUpdatedBefore(before: Date, limit: number): Promise<string[]>;
  /** invariant: anyone's; what they hold cascades. */
  deleteMany(chatIds: readonly string[]): Promise<number>;
}
