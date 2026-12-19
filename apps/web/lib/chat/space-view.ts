/**
 * A space page's data: the space as the viewer may see it, its files,
 * its memory, the chats inside it (everyone's — the viewer's own open
 * normally, the others read-only) and those archived there, and the
 * viewer's role.
 */

import { getDataStore } from '@renkei/db';
import type { SpaceAccess } from './access';
import { listSpaceArtifacts, toAttachmentView } from './attachments';
import { ALWAYS_BUDGET_TOKENS, tokensOf } from './artifact-library';
import { readSpaceMemory } from './memory';
import { getSpaceRow, openSpaceInstructions } from './spaces';
import { listSpaceChats } from './store';
import type { ChatListItem, ChatToolConfigView, SpaceArtifactView } from './views';

export interface SpaceView {
  space: {
    id: string;
    name: string;
    description: string | null;
    instructions: string | null;
    toolConfig: ChatToolConfigView | null;
    /** The model the space's new chats start on; null for none of its own. */
    llmModelId: string | null;
    ownerSubject: string;
    ownerName: string | null;
    createdAt: string;
    updatedAt: string;
  };
  role: 'owner' | 'editor' | 'viewer';
  /** Who is looking, so the page can tell their own artifacts from others'. */
  viewerSubject: string;
  files: SpaceArtifactView[];
  /** Tokens the `always` artifacts take per turn, against the budget. */
  alwaysTokens: { used: number; budget: number };
  memory: {
    summary: string | null;
    entries: {
      id: string;
      content: string;
      authorName: string | null;
      chatId: string | null;
      createdAt: string;
    }[];
  };
  chats: ChatListItem[];
  /** The space's archived chats, newest first: the Chats tab's Archived filter. */
  archivedChats: ChatListItem[];
}

export async function loadSpaceView(
  viewerSubject: string,
  spaceId: string,
  access: SpaceAccess
): Promise<SpaceView | null> {
  const space = await getSpaceRow(spaceId);
  if (!space) return null;
  const store = getDataStore();
  const [files, memory, chats, archivedChats] = await Promise.all([
    listSpaceArtifacts(spaceId),
    readSpaceMemory(spaceId, access.cipher, { maxEntries: 300 }),
    listSpaceChats([spaceId], null),
    listSpaceChats([spaceId], null, { archived: true }),
  ]);
  const fileIds = files.map((file) => file.id);
  const fileChatIds = [...new Set(files.flatMap((file) => (file.chatId ? [file.chatId] : [])))];
  const [textSizes, usage, fileChats] = await Promise.all([
    fileIds.length > 0 ? store.artifacts.textLengths(fileIds) : Promise.resolve([]),
    fileIds.length > 0 ? store.artifacts.referenceCounts(fileIds) : Promise.resolve([]),
    fileChatIds.length > 0 ? store.chats.listByIds(fileChatIds) : Promise.resolve([]),
  ]);
  const charsOf = new Map(textSizes.map((row) => [row.id, row.chars]));
  const usingOf = new Map(usage.map((row) => [row.artifactId, row.count]));
  const chatOf = new Map(fileChats.map((chat) => [chat.id, chat]));
  const subjects = [
    space.ownerSubject,
    ...files.map((file) => file.ownerSubject),
    ...chats.map((chat) => chat.ownerSubject),
    ...archivedChats.map((chat) => chat.ownerSubject),
    ...memory.entries.flatMap((entry) => (entry.authorSubject ? [entry.authorSubject] : [])),
  ];
  const unique = [...new Set(subjects)];
  const identities = unique.length > 0 ? await store.identities.listBySubjects(unique) : [];
  const names = new Map(identities.map((row) => [row.subject, row.displayName ?? row.email]));
  const role = access.role === 'owner' ? 'owner' : access.role === 'editor' ? 'editor' : 'viewer';
  const listItemOf = (chat: (typeof chats)[number]): ChatListItem => ({
    id: chat.id,
    title: chat.title,
    spaceId: chat.spaceId,
    spaceName: space.name,
    spaceKind: space.kind,
    ...(space.local ? { spaceLocal: true } : {}),
    // The space page names the branch in its own repository section.
    spaceBranch: null,
    updatedAt: chat.updatedAt.toISOString(),
    lastMessageAt: chat.lastMessageAt ? chat.lastMessageAt.toISOString() : null,
    archived: chat.archivedAt !== null,
    temporary: chat.temporary,
    ownerSubject: chat.ownerSubject,
    ownerName: chat.ownerSubject === viewerSubject ? null : (names.get(chat.ownerSubject) ?? null),
    via: chat.ownerSubject === viewerSubject ? 'owner' : 'space',
  });

  return {
    space: {
      id: space.id,
      name: space.name,
      description: space.description,
      instructions: openSpaceInstructions(space, access.cipher),
      toolConfig: space.toolConfig,
      llmModelId: space.llmModelId,
      ownerSubject: space.ownerSubject,
      ownerName: names.get(space.ownerSubject) ?? null,
      createdAt: space.createdAt.toISOString(),
      updatedAt: space.updatedAt.toISOString(),
    },
    role,
    viewerSubject,
    files: files.map((file) => ({
      ...toAttachmentView(file),
      mode: file.mode,
      origin: file.origin,
      ownerSubject: file.ownerSubject,
      ownerName:
        file.ownerSubject === viewerSubject ? null : (names.get(file.ownerSubject) ?? null),
      chat:
        file.origin === 'model' && file.chatId && chatOf.has(file.chatId)
          ? { id: file.chatId, title: chatOf.get(file.chatId)?.title ?? null }
          : null,
      spacesUsing: usingOf.get(file.id) ?? 1,
      tokens: tokensOf(charsOf.get(file.id) ?? 0),
      createdAt: file.createdAt.toISOString(),
    })),
    alwaysTokens: {
      used: files
        .filter((file) => file.mode === 'always')
        .reduce((sum, file) => sum + tokensOf(charsOf.get(file.id) ?? 0), 0),
      budget: ALWAYS_BUDGET_TOKENS,
    },
    memory: {
      summary: memory.summary,
      entries: memory.entries.map((entry) => ({
        id: entry.id,
        content: entry.content,
        authorName: entry.authorSubject ? (names.get(entry.authorSubject) ?? null) : null,
        chatId: entry.chatId,
        createdAt: entry.createdAt.toISOString(),
      })),
    },
    chats: chats.map(listItemOf),
    archivedChats: archivedChats.map(listItemOf),
  };
}
