/**
 * A person's data, gathered for export: who they are, every preference
 * they saved, their memory, the spaces they own (instructions and
 * space memory), what they told Renkei about themselves and what their
 * teams say of themselves, and every chat they own — archived and
 * temporary ones and the conversation that asked about them
 * too — with its messages opened under the chat's own key, the files
 * attached to each message listed (not their bytes), and its latest
 * compaction summary.
 *
 * Everything is read as the owner, through the same modules the pages
 * use, so a chat whose key cannot be opened right now comes out with its
 * messages as markers and `keyUnavailable` set, rather than failing the
 * whole export. Chats in someone else's space are the person's own and
 * come too; other people's chats they can merely read do not.
 */

import { getDataStore, type ChatRecord } from '@renkei/db';
import { readPersonContext } from '@renkei/agents/person-context';
import { readTeamContext, teamsCarried } from '@renkei/agents/team-context';
import { cipherFor } from '@/lib/chat/chat-keys';
import { listMessages } from '@/lib/chat/messages';
import { latestChatSummary } from '@/lib/chat/compaction';
import { listOwnedSpaces, listSpacesById, openSpaceInstructions } from '@/lib/chat/spaces';
import { SPACE_MEMORY_HARD_CAP, readSpaceMemory } from '@/lib/chat/memory';
import { USER_MEMORY_HARD_CAP, readUserMemory } from '@/lib/chat/user-memory';
import type {
  ExportAttachment,
  ExportChat,
  ExportData,
  ExportMemory,
  ExportSpace,
  ExportTeams,
} from './types';

/** Far above any real account; the store wants a bound. */
const MAX_CHATS = 100_000;
/** Chats opened at once: each is a key fetch and a few reads. */
const CONCURRENCY = 6;

const iso = (date: Date): string => date.toISOString();

function memoryOf(memory: {
  summary: string | null;
  entries: { id: string; content: string; chatId: string | null; createdAt: Date }[];
}): ExportMemory {
  return {
    summary: memory.summary,
    entries: memory.entries.map((entry) => ({
      id: entry.id,
      content: entry.content,
      chatId: entry.chatId,
      createdAt: iso(entry.createdAt),
    })),
  };
}

async function inBatches<T, R>(
  items: T[],
  size: number,
  each: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = [];
  for (let at = 0; at < items.length; at += size) {
    out.push(...(await Promise.all(items.slice(at, at + size).map(each))));
  }
  return out;
}

async function collectChat(
  chat: ChatRecord,
  subject: string,
  spaceNames: Map<string, string>
): Promise<ExportChat> {
  const cipher = await cipherFor('chat', chat, subject, 'owner');
  const [messages, attachments, summary] = await Promise.all([
    listMessages(chat.id, cipher),
    getDataStore().artifacts.listByChat(chat.id),
    latestChatSummary(chat.id, cipher),
  ]);
  const byMessage = new Map<string, ExportAttachment[]>();
  for (const row of attachments) {
    if (!row.messageId) continue;
    byMessage.set(row.messageId, [
      ...(byMessage.get(row.messageId) ?? []),
      { filename: row.filename, contentType: row.contentType, sizeBytes: row.sizeBytes },
    ]);
  }
  return {
    id: chat.id,
    kind: chat.kind,
    title: chat.title,
    spaceId: chat.spaceId,
    spaceName: chat.spaceId ? (spaceNames.get(chat.spaceId) ?? null) : null,
    archived: chat.archivedAt !== null,
    temporary: chat.temporary,
    keyUnavailable: cipher.unavailable !== null,
    createdAt: iso(chat.createdAt),
    updatedAt: iso(chat.updatedAt),
    summary: summary?.content ?? null,
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      kind: message.kind,
      status: message.status,
      model: message.model,
      createdAt: iso(message.createdAt),
      blocks: message.blocks,
      attachments: byMessage.get(message.id) ?? [],
    })),
  };
}

async function collectSpaces(subject: string): Promise<ExportSpace[]> {
  const spaces = await listOwnedSpaces(subject);
  return inBatches(spaces, CONCURRENCY, async (space) => {
    const cipher = await cipherFor('space', space, subject, 'owner');
    const memory = await readSpaceMemory(space.id, cipher, {
      maxEntries: SPACE_MEMORY_HARD_CAP,
    });
    return {
      id: space.id,
      kind: space.kind,
      name: space.name,
      description: space.description,
      instructions: openSpaceInstructions(space, cipher),
      repo: space.repo,
      createdAt: iso(space.createdAt),
      updatedAt: iso(space.updatedAt),
      memory: memoryOf(memory),
    };
  });
}

/** The teams the person is on, each with its own words, and what their chats carry of them. */
async function collectTeams(subject: string): Promise<ExportTeams> {
  const [rows, carried] = await Promise.all([
    getDataStore().teams.contextsFor(subject),
    teamsCarried(subject),
  ]);
  const teams = await inBatches(rows, CONCURRENCY, async (row) => {
    const context = await readTeamContext(row.teamId);
    return {
      id: row.teamId,
      name: row.name,
      context: context.markdown,
      contextUnavailable: context.unavailable,
      members: row.members.map((member) => ({
        name: member.name,
        role: member.role,
        you: member.subject === subject,
      })),
    };
  });
  return { teams, summary: carried.summary, notes: carried.notes };
}

export async function collectExportData(subject: string, now: Date): Promise<ExportData> {
  const store = getDataStore();
  const [identity, preferences, memory, spaces, chats, about, teams] = await Promise.all([
    store.identities.get(subject),
    store.userPreferences.listBySubject(subject),
    readUserMemory(subject, { maxEntries: USER_MEMORY_HARD_CAP }),
    collectSpaces(subject),
    store.chats.listOwned(subject, { includeArchived: true, everyKind: true, limit: MAX_CHATS }),
    // A document that will not open is left out, as a chat's text is.
    readPersonContext(subject).then((context) => context.markdown),
    collectTeams(subject),
  ]);
  const spaceIds = [
    ...new Set(chats.map((chat) => chat.spaceId).filter((id): id is string => id !== null)),
  ];
  const spaceNames = new Map(
    (await listSpacesById(spaceIds)).map((space) => [space.id, space.name])
  );
  return {
    exportedAt: iso(now),
    person: {
      subject,
      displayName: identity?.displayName ?? null,
      email: identity?.email ?? null,
    },
    about,
    teams,
    preferences,
    memory: memoryOf(memory),
    spaces,
    chats: await inBatches(chats, CONCURRENCY, (chat) => collectChat(chat, subject, spaceNames)),
  };
}
