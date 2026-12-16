/**
 * security: ownership is structural. A chat is written only under its
 * owner's subject, so someone else's chat resolves to "not found" from every
 * mutation. Reading is broader (access.ts decides who may view what); this
 * module only fetches and changes rows.
 */

import { getDataStore, type ChatRecord } from '@renkei/db';
import { parseChatToolAnswers, type ChatToolAnswers } from './chat-permissions';
import { resolveTenantBlobStore } from '@renkei/blob-store';
import { isUuid } from '@/lib/uuid';
import { parseToolConfig, toolConfigJson, type ChatToolConfig } from './tool-config';
import { createKey, deleteKey, wrapKeyUnder, wrapKeyUnderSpace } from './chat-keys';
import { preferredChatModelId } from './preferred-model';

export interface ChatRow {
  id: string;
  ownerSubject: string;
  spaceId: string | null;
  /** invariant: the project the chat asks about (lib/projects/ask.ts); null for none. */
  projectId: string | null;
  title: string | null;
  llmModelId: string | null;
  toolConfig: ChatToolConfig | null;
  thinkingEnabled: boolean;

  autoMode: boolean;
  /** invariant: true once the model's one automatic title has been attempted (chat-title-tools.ts). */
  autoTitleAsked: boolean;

  temporary: boolean;
  /** invariant: a code chat's worktree on the sandbox worker (lib/code/spaces.ts); null until its first turn makes one. */
  workspaceId: string | null;
  /** invariant: the owner's "in this chat" answers from the permission card (chat-permissions.ts). */
  toolAnswers?: ChatToolAnswers;
  lastMessageAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** why: the sidebar's ceiling; beyond it, search narrows. */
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
    /** invariant: touched at or after this instant. */
    since?: Date;
    /** invariant: touched before this instant; it is the "load more" cursor. */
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

export async function hasOwnedChatBefore(ownerSubject: string, before: Date): Promise<boolean> {
  return getDataStore().chats.hasOwnedBefore(ownerSubject, before);
}

export async function listSpaceChats(
  spaceIds: string[],
  excludeOwner: string | null,
  options: { since?: Date } = {}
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
  /** invariant: never with a space. */
  projectId?: string | null;
  /** invariant: null takes the space's model, else the owner's preferred one (preferred-model.ts). */
  llmModelId: string | null;
  toolConfig: ChatToolConfig | null;
  thinkingEnabled: boolean;
  /** invariant: defaults to off; callers opt in. */
  autoMode?: boolean;
  /** invariant: never in a space (the caller checks). */
  temporary?: boolean;
}): Promise<string> {
  const id = await getDataStore().chats.create({
    ownerSubject: input.ownerSubject,
    spaceId: input.spaceId,
    projectId: input.projectId ?? null,
    llmModelId: input.llmModelId ?? (await preferredChatModelId(input.ownerSubject, input.spaceId)),
    toolConfig: input.toolConfig ? toolConfigJson(input.toolConfig) : null,
    thinkingEnabled: input.thinkingEnabled,
    autoMode: input.autoMode ?? false,
    temporary: input.temporary ?? false,
  });
  // why: every row the chat will hold is sealed under the chat's own key,
  // wrapped for its owner (chat-keys.ts). In a space, also under the space's
  // key, so every member of the space opens it.
  const chat = { id, ownerSubject: input.ownerSubject };
  await createKey('chat', chat);
  if (input.spaceId) await wrapKeyUnderSpace(chat, input.spaceId);
  // why: a kept chat about a project also opens under the project's key, so
  // its project manager reads it (access.ts) without the asker's session.
  // A quick question is the asker's alone.
  if (input.projectId && !input.temporary) {
    await wrapKeyUnder('chat', chat, { kind: 'project', resourceId: input.projectId });
  }
  return id;
}

export interface ChatPatch {
  title?: string | null;
  llmModelId?: string | null;
  toolConfig?: ChatToolConfig | null;
  thinkingEnabled?: boolean;
  autoMode?: boolean;
  /** invariant: only while the chat has no message yet and is in no space (the route checks). */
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
  return getDataStore().chats.update(ownerSubject, chatId, {
    ...rest,
    ...(toolConfig !== undefined
      ? { toolConfig: toolConfig ? toolConfigJson(toolConfig) : null }
      : {}),
  });
}

/** invariant: moving is only a space_id change; the chat keeps everything else. */
export async function moveChatToSpace(
  ownerSubject: string,
  chatId: string,
  spaceId: string | null
): Promise<boolean> {
  if (!isUuid(chatId)) return false;
  const moved = await getDataStore().chats.move(ownerSubject, chatId, spaceId);
  // why: into a space, the space's members open the chat through its key.
  // Out of one, the old wrapping stays inert: the space's access rules no
  // longer resolve the chat, so nobody reaches it that way.
  if (moved && spaceId) {
    await wrapKeyUnderSpace({ id: chatId, ownerSubject }, spaceId);
  }
  return moved;
}

/**
 * invariant: a chat's delete takes its own files with it, and only those. A
 * file a space holds, a person was shared, or someone else owns outlives
 * the chat (docs/artifacts-design.md). It throws, with the chat left in
 * place, when a kept file's key cannot be made its own or a blob cannot be
 * deleted; a later delete tries again.
 *
 * why: a kept file is detached (`chat_id` cleared, which the column's
 * cascade would otherwise act on) only once its key is its own, so it stays
 * readable with the chat's key gone. The rest have their bytes deleted
 * before their rows, as the retention sweep does.
 */
async function settleChatArtifacts(ownerSubject: string, chatId: string): Promise<void> {
  const store = getDataStore();
  const detach: string[] = [];
  for (const kept of await store.artifacts.listKeptInChats([chatId])) {
    if (kept.keyKind !== 'artifact') {
      // why: still under the chat's key (a row from before artifacts had their own).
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

/** invariant: the title is set only while the chat has none. */
export async function touchChat(
  chatId: string,
  input: { titleIfMissing?: string; llmModelId?: string | null }
): Promise<void> {
  await getDataStore().chats.touch(chatId, input);
}

/**
 * invariant: a chat has one automatic title to claim (chat-title-tools.ts).
 * The call that claims it gets the title as it stands, the placeholder the
 * send wrote from the first prompt; null means it was already claimed.
 */
export async function claimAutoTitle(
  chatId: string
): Promise<{ placeholder: string | null } | null> {
  return getDataStore().chats.claimAutoTitle(chatId);
}

/**
 * why: only while the title is still `expected`, so a title the person set
 * by hand while the model was thinking is never overwritten.
 */
export async function renameChatIfTitledAs(
  chatId: string,
  expected: string | null,
  title: string
): Promise<boolean> {
  return getDataStore().chats.renameIfTitledAs(chatId, expected, title);
}
