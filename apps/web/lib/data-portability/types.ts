/**
 * invariant: plain data, dates as ISO strings, every text already opened. The
 * server modules (collect.ts, apply-import.ts) read and write the store, and
 * everything between (the zip's files, the portable profile, the parsers) is
 * pure and tested in node.
 */

import type { LlmContentBlock } from '@renkei/agent-llm';

/**
 * invariant: bumped when a file in the zip changes shape, so an importer can
 * tell.
 */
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
  /** invariant: newest first, as the memory page lists them. */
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
  title: string | null;
  spaceId: string | null;
  spaceName: string | null;
  archived: boolean;
  temporary: boolean;
  /**
   * invariant: the chat's key could not be opened, and its messages read as
   * markers.
   */
  keyUnavailable: boolean;
  createdAt: string;
  updatedAt: string;
  /** invariant: the latest compaction summary of the chat, if it has one. */
  summary: string | null;
  /** invariant: in order (by seq). */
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

export interface ExportData {
  exportedAt: string;
  person: ExportPerson;
  /** invariant: by key, values as stored. */
  preferences: { key: string; value: unknown }[];
  memory: ExportMemory;
  spaces: ExportSpace[];
  /** invariant: most recently touched first. */
  chats: ExportChat[];
}

/** invariant: detected from the files' shape. */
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
  /** invariant: alternating roles, none empty. */
  messages: ImportedMessage[];
}

export interface ImportPlan {
  sources: ImportSource[];
  /** invariant: deduplicated, each within the memory entry limit. */
  memories: string[];
  chats: ImportedChat[];
  /** invariant: what was left out and why, in words for the person. */
  notes: string[];
}

export interface ImportFile {
  name: string;
  text: string;
}

export interface ImportPreview {
  /** example: display names, "ChatGPT", "Claude", … */
  sources: string[];
  memories: number;
  chats: number;
  messages: number;
  /** why: the first few, to show what was understood. */
  sampleMemories: string[];
  sampleChats: { title: string; messages: number }[];
  notes: string[];
}

export interface ImportOutcome {
  memoriesAdded: number;
  /** invariant: left out because memory was full. */
  memoriesNoRoom: number;
  chatsAdded: number;
  messagesAdded: number;
  /**
   * invariant: set when the import stopped early, naming what could not be
   * written.
   */
  stopped: 'memory-key' | 'chat-key' | null;
}
