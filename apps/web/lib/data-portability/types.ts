/**
 * The shapes a person's data takes on its way out of Renkei (export) and
 * on its way in from another assistant (import). Plain data, dates as ISO
 * strings, every text already opened: the server modules (collect.ts,
 * apply-import.ts) read and write the store, and everything between —
 * the zip's files, the portable profile, the parsers — is pure and tested
 * in node.
 */

import type { LlmContentBlock } from '@renkei/agent-llm';

/** Bumped when a file in the zip changes shape, so an importer can tell. */
export const EXPORT_FORMAT_VERSION = 1;
export const EXPORT_FORMAT = 'renkei-export';

export interface ExportPerson {
  subject: string;
  displayName: string | null;
  email: string | null;
}

export interface ExportMemoryEntry {
  id: string;
  content: string;
  chatId: string | null;
  createdAt: string;
}

export interface ExportMemory {
  summary: string | null;
  /** Newest first, as the memory page lists them. */
  entries: ExportMemoryEntry[];
}

export interface ExportAttachment {
  filename: string;
  contentType: string;
  sizeBytes: number;
}

export interface ExportMessage {
  id: string;
  role: 'user' | 'assistant';
  kind: string;
  status: string;
  model: string | null;
  createdAt: string;
  blocks: LlmContentBlock[];
  attachments: ExportAttachment[];
}

export interface ExportChat {
  id: string;
  /**
   * 'about' is the conversation in which the person was asked about
   * themselves (lib/chat/about-chat.ts); every other chat is 'chat'.
   */
  kind: 'chat' | 'about';
  title: string | null;
  spaceId: string | null;
  spaceName: string | null;
  archived: boolean;
  temporary: boolean;
  /** The chat's key could not be opened: its messages read as markers. */
  keyUnavailable: boolean;
  createdAt: string;
  updatedAt: string;
  /** The latest compaction summary of the chat, if it has one. */
  summary: string | null;
  /** In order (by seq). */
  messages: ExportMessage[];
}

export interface ExportSpace {
  id: string;
  kind: 'chat' | 'code';
  name: string;
  description: string | null;
  instructions: string | null;
  repo: { provider: string; fullName: string; branch: string } | null;
  createdAt: string;
  updatedAt: string;
  memory: ExportMemory;
}

/** A team the person is on, with what the team says of itself. */
export interface ExportTeam {
  id: string;
  name: string;
  /** The team's context as its leaders wrote it; '' when it has none. */
  context: string;
  /** The context is there but could not be opened: it is not included. */
  contextUnavailable: boolean;
  members: { name: string; role: 'leader' | 'member'; you: boolean }[];
}

export interface ExportTeams {
  teams: ExportTeam[];
  /** What the person's chats carry of their teams; null when nothing. */
  summary: string | null;
  /** The person's own notes on that; '' when they have none. */
  notes: string;
}

export interface ExportData {
  exportedAt: string;
  person: ExportPerson;
  /** What the person told Renkei about themselves, as the markdown they keep; '' when nothing. */
  about: string;
  teams: ExportTeams;
  /** Every preference the person saved, by key, values as stored. */
  preferences: { key: string; value: unknown }[];
  memory: ExportMemory;
  spaces: ExportSpace[];
  /** Most recently touched first. */
  chats: ExportChat[];
}

/** Where an import came from, as detected from its files. */
export type ImportSource = 'chatgpt' | 'claude' | 'gemini' | 'renkei' | 'markdown';

export interface ImportedMessage {
  role: 'user' | 'assistant';
  text: string;
  createdAt: string | null;
}

export interface ImportedChat {
  title: string;
  source: ImportSource;
  createdAt: string | null;
  /** Alternating roles, none empty. */
  messages: ImportedMessage[];
}

export interface ImportPlan {
  sources: ImportSource[];
  /** Deduplicated, each within the memory entry limit. */
  memories: string[];
  chats: ImportedChat[];
  /** What was left out and why, in words for the person. */
  notes: string[];
}

/** One file of an upload, as text (a zip's members unpacked by read-upload.ts). */
export interface ImportFile {
  name: string;
  text: string;
}

/** What the import route shows before anything is written. */
export interface ImportPreview {
  /** Display names: "ChatGPT", "Claude", … */
  sources: string[];
  memories: number;
  chats: number;
  messages: number;
  /** The first few, to show what was understood. */
  sampleMemories: string[];
  sampleChats: { title: string; messages: number }[];
  notes: string[];
}

/** What an import wrote. */
export interface ImportOutcome {
  memoriesAdded: number;
  /** Left out because memory was full. */
  memoriesNoRoom: number;
  chatsAdded: number;
  messagesAdded: number;
  /** Set when the import stopped early: what could not be written. */
  stopped: 'memory-key' | 'chat-key' | null;
}
