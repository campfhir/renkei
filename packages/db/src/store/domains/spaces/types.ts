/**
 * Chat spaces — and code spaces, the same row with a repository on it
 * (migrations 092, 102), or with its files on the person's own machine
 * (migration 219) — with their memory (space_memories).
 * Instructions and memory come back sealed, as stored; who may open a
 * space is apps/web/lib/chat/access.ts's decision.
 */

export interface SpaceRecord {
  id: string;
  ownerSubject: string;
  /** `chat` or `code`, as stored. */
  kind: string;
  name: string;
  description: string | null;
  /** Sealed, as stored. */
  instructions: string | null;
  /** The stored JSON, unparsed. */
  toolConfig: unknown;
  /**
   * The space's own tool settings for its chats (Allow, Ask), stored JSON
   * unparsed (apps/web/lib/chat/space-permissions.ts reads it); null when
   * there are none.
   */
  toolPermissions: unknown;
  repoProvider: string | null;
  repoFullName: string | null;
  repoBranch: string | null;
  workspaceId: string | null;
  /** A code space whose files are on the person's own machine: no repository, no checkout. */
  local: boolean;
  /** The model the space's new chats start on; null for none of its own. */
  llmModelId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewSpace {
  ownerSubject: string;
  name: string;
  description: string | null;
  toolConfig: unknown;
  /** A code space's repository; absent (and not `local`) makes a chat space. */
  repo?: { provider: string; fullName: string; branch: string | null };
  /** A code space on the person's own machine; it names no repository, so `repo` is ignored. */
  local?: boolean;
}

/** Absent fields stay; every update bumps `updatedAt`, unless `keepUpdatedAt` is set. */
export interface SpacePatch {
  /** A change made on the owner's behalf, not by them (a description read from the README): the list order stays. */
  keepUpdatedAt?: boolean;
  name?: string;
  description?: string | null;
  /** Sealed instructions, or null to clear. */
  instructions?: string | null;
  toolConfig?: unknown;
  /** JSON-serializable, or null to clear. */
  toolPermissions?: unknown;
  repo?: { provider: string; fullName: string; branch: string | null };
  workspaceId?: string | null;
  /** The space's model, or null for none of its own. */
  llmModelId?: string | null;
}

export interface SpaceMemoryRecord {
  id: string;
  spaceId: string;
  kind: string;
  /** Sealed, as stored. */
  content: string;
  authorSubject: string | null;
  chatId: string | null;
  createdAt: Date;
}

export type MemoryTarget = { kind: 'all' } | { kind: 'entries'; ids: string[] };

export interface SpaceStore {
  get(spaceId: string): Promise<SpaceRecord | null>;
  /** An owner's spaces, most recently updated first (ties by id). */
  listOwned(ownerSubject: string): Promise<SpaceRecord[]>;
  /**
   * The code spaces on a repository — the provider as spaces store it, the
   * name whatever its case — oldest first (ties by id).
   */
  listByRepository(provider: string, fullName: string): Promise<SpaceRecord[]>;
  /**
   * These spaces (unknown ids left out): most recently updated first,
   * or with `orderBy: 'name'` by name ascending — each with id as the
   * tie-breaker.
   */
  listByIds(spaceIds: string[], options?: { orderBy?: 'updated' | 'name' }): Promise<SpaceRecord[]>;
  /**
   * These spaces (unknown ids left out) with how many unexpired grants
   * each has, by id.
   */
  withGrantCounts(
    spaceIds: string[]
  ): Promise<{ id: string; name: string; kind: string; grants: number }[]>;
  /** A new space (no instructions yet); its id. */
  create(space: NewSpace): Promise<string>;
  /** Change a space by id; false when there is none. */
  update(spaceId: string, patch: SpacePatch): Promise<boolean>;
  /** Delete one of the owner's spaces (its memory and references cascade; its chats leave it). */
  delete(ownerSubject: string, spaceId: string): Promise<boolean>;
  /** A space's memory rows (entries and the summary), newest first (ties by id), at most `limit`. */
  listMemory(spaceId: string, limit: number): Promise<SpaceMemoryRecord[]>;
  /**
   * Append one sealed entry, then drop the space's entries beyond the
   * newest `keep` (ties by id); the new entry's id.
   */
  appendMemory(entry: {
    spaceId: string;
    content: string;
    authorSubject: string;
    chatId: string | null;
    keep: number;
  }): Promise<string>;
  /** Delete all of a space's memory, or these rows of it; how many went. */
  forgetMemory(spaceId: string, target: MemoryTarget): Promise<number>;
}
