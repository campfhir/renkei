/**
 * Chats and their rows — the data layer under every chat surface, over
 * the data store's `chats` repository.
 *
 * Ownership is structural: a chat is written only under its owner's
 * subject, so someone else's chat resolves to "not found" from every
 * mutation. Reading is broader (access.ts decides who may view what);
 * this module only knows how to fetch and change rows.
 */

import { getDataStore, type ChatKind, type ChatRecord } from '@renkei/db';
import { parseChatToolAnswers, type ChatToolAnswers } from './chat-permissions';
import { resolveTenantBlobStore } from '@renkei/blob-store';
import { isUuid } from '@/lib/uuid';
import { parseToolConfig, toolConfigJson, type ChatToolConfig } from './tool-config';
import { createKey, deleteKey, wrapKeyUnderSpace } from './chat-keys';
import { preferredChatModelId } from './preferred-model';

export interface ChatRow {
  id: string;
  ownerSubject: string;
  /** 'about' is the About you interview (about-chat.ts); everything else is 'chat'. */
  kind: ChatKind;
  spaceId: string | null;
  /** The project the chat asks about (lib/projects/ask.ts); null for none. */
  projectId: string | null;
  title: string | null;
  llmModelId: string | null;
  toolConfig: ChatToolConfig | null;
  thinkingEnabled: boolean;
  /** See ChatView.autoMode. */
  autoMode: boolean;
  /** The model's one automatic title has been attempted (chat-title-tools.ts). */
  autoTitleAsked: boolean;
  /** See ChatView.temporary. */
  temporary: boolean;
  /** A code chat's worktree on the sandbox worker (lib/code/spaces.ts); null until its first turn makes one. */
  workspaceId: string | null;
  /** The owner's "in this chat" answers from the permission card (chat-permissions.ts). */
  toolAnswers?: ChatToolAnswers;
  lastMessageAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The sidebar's ceiling — beyond it, search narrows. */
export const CHAT_LIST_LIMIT = 200;

function rowOf(chat: ChatRecord): ChatRow {
  const { toolPermissions, ...rest } = chat;
  return {
    ...rest,
    toolConfig: parseToolConfig(chat.toolConfig),
    toolAnswers: parseChatToolAnswers(toolPermissions),
  };
}

export async function getChatRow(chatId: string): Promise<ChatRow | null> {
  if (!isUuid(chatId)) return null;
  const chat = await getDataStore().chats.get(chatId);
  return chat ? rowOf(chat) : null;
}

export async function getChatForOwner(
  ownerSubject: string,
  chatId: string
): Promise<ChatRow | null> {
  const row = await getChatRow(chatId);
  return row && row.ownerSubject === ownerSubject ? row : null;
}

export async function listOwnedChats(
  ownerSubject: string,
  options: {
    includeArchived?: boolean;
    /** Only chats touched at or after this instant. */
    since?: Date;
    /** Only chats touched before this instant — the "load more" cursor. */
    before?: Date;
    limit?: number;
  } = {}
): Promise<ChatRow[]> {
  const rows = await getDataStore().chats.listOwned(ownerSubject, {
    ...options,
    limit: options.limit ?? CHAT_LIST_LIMIT,
  });
  return rows.map(rowOf);
}

/** Whether the owner has a chat touched before `before` — the "load more" button's cue to appear. */
export async function hasOwnedChatBefore(ownerSubject: string, before: Date): Promise<boolean> {
  return getDataStore().chats.hasOwnedBefore(ownerSubject, before);
}

/** Chats sitting in these spaces, other than the viewer's own. */
export async function listSpaceChats(
  spaceIds: string[],
  excludeOwner: string | null,
  options: { since?: Date; archived?: boolean } = {}
): Promise<ChatRow[]> {
  const ids = spaceIds.filter(isUuid);
  if (ids.length === 0) return [];
  const rows = await getDataStore().chats.listInSpaces(ids, {
    excludeOwner,
    ...options,
    limit: CHAT_LIST_LIMIT,
  });
  return rows.map(rowOf);
}

export async function listChatsById(chatIds: string[]): Promise<ChatRow[]> {
  const ids = chatIds.filter(isUuid);
  if (ids.length === 0) return [];
  return (await getDataStore().chats.listByIds(ids)).map(rowOf);
}

export async function createChat(input: {
  ownerSubject: string;
  spaceId: string | null;
  /** The project the chat asks about; never with a space. */
  projectId?: string | null;
  /** Null takes the space's model, else the owner's preferred one (preferred-model.ts). */
  llmModelId: string | null;
  toolConfig: ChatToolConfig | null;
  thinkingEnabled: boolean;
  /** See ChatRow.autoMode. Defaults to off — callers opt in. */
  autoMode?: boolean;
  /** See ChatView.temporary; never in a space (the caller checks). */
  temporary?: boolean;
  /** See ChatRow.kind. Defaults to 'chat'. */
  kind?: ChatKind;
}): Promise<string> {
  const id = await getDataStore().chats.create({
    ownerSubject: input.ownerSubject,
    spaceId: input.spaceId,
    projectId: input.projectId ?? null,
    llmModelId:
      input.llmModelId ??
      (input.kind === 'about'
        ? null
        : await preferredChatModelId(input.ownerSubject, input.spaceId)),
    toolConfig: input.toolConfig ? toolConfigJson(input.toolConfig) : null,
    thinkingEnabled: input.thinkingEnabled,
    autoMode: input.autoMode ?? false,
    temporary: input.temporary ?? false,
    ...(input.kind ? { kind: input.kind } : {}),
  });
  // The chat's own key, wrapped for its owner (chat-keys.ts): every row
  // the chat will hold is sealed under it. In a space, also under the
  // space's key, so every member of the space opens it.
  const chat = { id, ownerSubject: input.ownerSubject };
  await createKey('chat', chat);
  if (input.spaceId) await wrapKeyUnderSpace(chat, input.spaceId);
  return id;
}

export interface ChatPatch {
  title?: string | null;
  llmModelId?: string | null;
  toolConfig?: ChatToolConfig | null;
  thinkingEnabled?: boolean;
  autoMode?: boolean;
  /** Only while the chat has no message yet and is in no space (the route checks). */
  temporary?: boolean;
  archived?: boolean;
}

export async function updateChat(
  ownerSubject: string,
  chatId: string,
  patch: ChatPatch
): Promise<boolean> {
  if (!isUuid(chatId)) return false;
  const { toolConfig, ...rest } = patch;
  const updated = await getDataStore().chats.update(ownerSubject, chatId, {
    ...rest,
    ...(toolConfig !== undefined
      ? { toolConfig: toolConfig ? toolConfigJson(toolConfig) : null }
      : {}),
  });
  if (updated && patch.archived === true) await expungeCopies([chatId]);
  return updated;
}

/**
 * An archived chat's copies of SharePoint and OneDrive files go: the
 * files live there, and the copy is fetched again if the chat is ever
 * looked at (artifact-save-back.ts). The rows stay, so the files are
 * still listed. The agents worker does the same for the chats it
 * archives as idle (chat-sweep.ts).
 */
async function expungeCopies(chatIds: string[]): Promise<void> {
  const copies = await getDataStore().artifacts.listCopiesInChats(chatIds);
  if (copies.length === 0) return;
  const blobStore = await resolveTenantBlobStore();
  if (!blobStore.ok) return;
  for (const copy of copies) await blobStore.val.deleteObject(copy.blobKey);
}

/** Moving is only a space_id change; the chat keeps everything else. */
export async function moveChatToSpace(
  ownerSubject: string,
  chatId: string,
  spaceId: string | null
): Promise<boolean> {
  if (!isUuid(chatId)) return false;
  const moved = await getDataStore().chats.move(ownerSubject, chatId, spaceId);
  // Into a space: the space's members open the chat through its key.
  // (Out of one: the old wrapping stays inert — the space's access rules
  // no longer resolve the chat, so nobody reaches it that way.)
  if (moved && spaceId) {
    await wrapKeyUnderSpace({ id: chatId, ownerSubject }, spaceId);
  }
  return moved;
}

/**
 * A chat's delete takes its own files with it, and only those. A file a
 * space holds, a person was shared, or someone else owns outlives the
 * chat (docs/artifacts-design.md): it is detached (`chat_id` cleared,
 * which the column's cascade would otherwise act on) once its key is its
 * own, so it stays readable with the chat's key gone. The rest have their
 * bytes deleted before their rows, as the retention sweep does. Throws,
 * with the chat left in place, when a kept file's key cannot be made its
 * own or a blob cannot be deleted; a later delete tries again.
 */
async function settleChatArtifacts(ownerSubject: string, chatId: string): Promise<void> {
  const store = getDataStore();
  const detach: string[] = [];
  for (const kept of await store.artifacts.listKeptInChats([chatId])) {
    if (kept.keyKind !== 'artifact') {
      // Still under the chat's key (a row from before artifacts had their own).
      // Only its owner's key can mint the new one, so only the owner's delete moves it.
      const { resolveArtifactAccess } = await import('./artifact-access');
      const { promoteKey } = await import('./artifact-library');
      const access =
        kept.ownerSubject === ownerSubject
          ? await resolveArtifactAccess(ownerSubject, kept.id)
          : null;
      if (!access || !(await promoteKey(access)).ok) {
        throw new Error(`artifact ${kept.id} outlives the chat but its key cannot be moved yet`);
      }
    }
    detach.push(kept.id);
  }
  await store.artifacts.detachFromChats(detach);
  const blobs = await store.artifacts.listBlobsInChats([chatId]);
  if (blobs.length === 0) return;
  const blobStore = await resolveTenantBlobStore();
  if (!blobStore.ok) throw new Error('the blob store is unavailable; chat files were not deleted');
  for (const blob of blobs) {
    const gone = await blobStore.val.deleteObject(blob.blobKey);
    if (!gone.ok && gone.err.type !== 'NOT_FOUND') {
      throw new Error(`a chat file's bytes could not be deleted: ${gone.err.type}`);
    }
    await store.artifacts.delete(blob.id);
    await deleteKey('artifact', blob.id);
  }
}

export async function deleteChat(ownerSubject: string, chatId: string): Promise<boolean> {
  if (!isUuid(chatId)) return false;
  const store = getDataStore();
  if (!(await getChatForOwner(ownerSubject, chatId))) return false;
  await settleChatArtifacts(ownerSubject, chatId);
  const deleted = await store.chats.delete(ownerSubject, chatId);
  if (deleted) {
    await store.resourceGrants.deleteForResource('chat', chatId);
    await deleteKey('chat', chatId);
  }
  return deleted;
}

/** Bumps activity; sets the title only while the chat has none. */
export async function touchChat(
  chatId: string,
  input: { titleIfMissing?: string; llmModelId?: string | null }
): Promise<void> {
  await getDataStore().chats.touch(chatId, input);
}

/**
 * Claims the chat's one automatic title (chat-title-tools.ts). Returns the
 * title as it stands — the placeholder the send wrote from the first prompt —
 * when this call is the one that claimed it, or null when it was already claimed.
 */
export async function claimAutoTitle(
  chatId: string
): Promise<{ placeholder: string | null } | null> {
  return getDataStore().chats.claimAutoTitle(chatId);
}

/**
 * Renames the chat only while its title is still `expected`, so a title the
 * person set by hand while the model was thinking is never overwritten.
 */
export async function renameChatIfTitledAs(
  chatId: string,
  expected: string | null,
  title: string
): Promise<boolean> {
  return getDataStore().chats.renameIfTitledAs(chatId, expected, title);
}
