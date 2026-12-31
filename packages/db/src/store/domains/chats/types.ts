/**
 * Chats: one row per conversation (migration 092 and later). Ownership is
 * structural — every owner-scoped write names the owner — and who else may
 * read a chat is apps/web/lib/chat/access.ts's decision, not the store's.
 */

/**
 * What a chat is for. 'about' is the conversation in which the model asks
 * a person about themselves (migration 275): theirs and kept, but not one
 * of the chats they browse.
 */
export type ChatKind = 'chat' | 'about';

export interface ChatRecord {
  id: string;
  ownerSubject: string;
  kind: ChatKind;
  spaceId: string | null;
  /** The project the chat is about (asking its assistant); null for none. */
  projectId: string | null;
  title: string | null;
  llmModelId: string | null;
  /** The stored JSON, unparsed (the caller validates it). */
  toolConfig: unknown;
  /**
   * The owner's per-chat tool answers from the permission card, stored
   * JSON unparsed (apps/web/lib/chat/chat-permissions.ts reads it); null
   * when there are none.
   */
  toolPermissions: unknown;
  thinkingEnabled: boolean;
  autoMode: boolean;
  autoTitleAsked: boolean;
  /** No memories, and deleted (not archived) after a day without activity. */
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
  /** Default null. */
  projectId?: string | null;
  llmModelId: string | null;
  /** JSON-serializable, or null. */
  toolConfig: unknown;
  thinkingEnabled: boolean;
  autoMode: boolean;
  /** Default false. */
  temporary?: boolean;
  /** Default 'chat'. */
  kind?: ChatKind;
}

/** Fields an owner may change; absent ones stay. `archived` sets or clears archived_at (now). */
export interface ChatRecordPatch {
  title?: string | null;
  llmModelId?: string | null;
  toolConfig?: unknown;
  thinkingEnabled?: boolean;
  autoMode?: boolean;
  /** The caller allows this only while the chat is empty. */
  temporary?: boolean;
  archived?: boolean;
}

export interface ChatStore {
  get(chatId: string): Promise<ChatRecord | null>;
  /**
   * An owner's chats, most recently touched first (ties by id). Archived
   * ones only with `includeArchived`, and those that are not of kind
   * 'chat' only with `everyKind`; `since` (inclusive) and `before`
   * (exclusive) bound `updatedAt`.
   */
  listOwned(
    ownerSubject: string,
    options: {
      includeArchived?: boolean;
      everyKind?: boolean;
      since?: Date;
      before?: Date;
      limit: number;
    }
  ): Promise<ChatRecord[]>;
  /** The owner's 'about' chat, the latest made when there are several; null when they have none. */
  findAbout(ownerSubject: string): Promise<ChatRecord | null>;
  /** The owner's unarchived chats in one space, most recently touched first (ties by id). */
  listOwnedInSpace(ownerSubject: string, spaceId: string, limit: number): Promise<ChatRecord[]>;
  /** The unarchived chats about one project, most recently touched first (ties by id). */
  listInProject(projectId: string, limit: number): Promise<ChatRecord[]>;
  /** Whether the owner has a chat of kind 'chat' with a message, touched before `before`. */
  hasOwnedBefore(ownerSubject: string, before: Date): Promise<boolean>;
  /**
   * The unarchived chats in these spaces — or, with `archived`, only the
   * archived ones — most recently touched first (ties by id), leaving out
   * `excludeOwner`'s own; `since` bounds `updatedAt` (inclusive).
   */
  listInSpaces(
    spaceIds: string[],
    options: { excludeOwner: string | null; since?: Date; archived?: boolean; limit: number }
  ): Promise<ChatRecord[]>;
  /** These chats (unknown ids left out), most recently touched first (ties by id). */
  listByIds(chatIds: string[]): Promise<ChatRecord[]>;
  /** A new chat; its id. */
  create(chat: NewChat): Promise<string>;
  /** Change one of the owner's chats, bumping `updatedAt`; false when it is not theirs or not there. */
  update(ownerSubject: string, chatId: string, patch: ChatRecordPatch): Promise<boolean>;
  /** Re-home one of the owner's chats (null: out of any space), bumping `updatedAt`. */
  move(ownerSubject: string, chatId: string, spaceId: string | null): Promise<boolean>;
  /** Delete one of the owner's chats (its rows cascade); false when it is not theirs. */
  delete(ownerSubject: string, chatId: string): Promise<boolean>;
  /** Activity: last message and update now; the title only while it has none; the model when given. */
  touch(
    chatId: string,
    input: { titleIfMissing?: string; llmModelId?: string | null }
  ): Promise<void>;
  /** Set the auto-title flag if unset; the title as it stood when this call set it, else null. */
  claimAutoTitle(chatId: string): Promise<{ placeholder: string | null } | null>;
  /** Rename only while the title is still `expected` (null: untitled); whether it changed. */
  renameIfTitledAs(chatId: string, expected: string | null, title: string): Promise<boolean>;
  /** The request overhead the chat's last turn measured, or null. */
  getRequestOverhead(chatId: string): Promise<number | null>;
  setRequestOverhead(chatId: string, tokens: number): Promise<void>;
  /** Record the chat's worktree on the sandbox worker. */
  setWorkspace(chatId: string, workspaceId: string | null): Promise<void>;
  /**
   * Replace the chat's per-chat tool answers (JSON-serializable, or null to
   * clear). Leaves `updatedAt` alone: answering a card is not activity
   * that should reorder the person's chat list.
   */
  setToolPermissions(chatId: string, value: unknown): Promise<void>;

  /**
   * Delete everyone's chats never written in (no last message) and created
   * before `createdBefore` that hold no message and no attachment; returns
   * their ids, sorted.
   */
  deleteAbandoned(createdBefore: Date): Promise<string[]>;
  /**
   * Archive the owner's unarchived chats of kind 'chat' last updated before
   * `updatedBefore` that have no running turn; returns their ids, sorted.
   */
  archiveIdle(ownerSubject: string, updatedBefore: Date): Promise<string[]>;
  /**
   * Up to `limit` temporary chats (anyone's) last updated before `before`
   * with no running turn, oldest first (ties by id).
   */
  listTemporaryIdleIds(before: Date, limit: number): Promise<string[]>;
  /** Up to `limit` chats (anyone's) last updated before `before`, oldest first (ties by id). */
  listIdsUpdatedBefore(before: Date, limit: number): Promise<string[]>;
  /** Delete these chats (anyone's; what they hold cascades); returns how many went. */
  deleteMany(chatIds: readonly string[]): Promise<number>;
}
