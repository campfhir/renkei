/**
 * invariant: a code space is the same row as a chat space, with a
 * repository on it (migrations 092, 102) or with its files on the person's
 * own machine (migration 219). Instructions and memory (space_memories)
 * come back sealed, as stored.
 *
 * security: who may open a space is apps/web/lib/chat/access.ts's decision.
 */

export interface SpaceRecord {
  id: string;
  ownerSubject: string;
  /** invariant: `chat` or `code`, as stored. */
  kind: string;
  name: string;
  description: string | null;
  /** invariant: sealed, as stored. */
  instructions: string | null;
  /** invariant: the stored JSON, unparsed. */
  toolConfig: unknown;
  /**
   * invariant: the space's own tool settings for its chats (Allow, Ask),
   * stored JSON unparsed (apps/web/lib/chat/space-permissions.ts reads it);
   * null when there are none.
   */
  toolPermissions: unknown;
  repoProvider: string | null;
  repoFullName: string | null;
  repoBranch: string | null;
  workspaceId: string | null;
  /**
   * invariant: a code space whose files are on the person's own machine: no repository, no checkout.
   */
  local: boolean;
  /** invariant: the model the space's new chats start on; null for none of its own. */
  llmModelId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewSpace {
  ownerSubject: string;
  name: string;
  description: string | null;
  toolConfig: unknown;
  /** invariant: absent (and not `local`) makes a chat space. */
  repo?: { provider: string; fullName: string; branch: string | null };
  /** invariant: a local code space names no repository, so `repo` is ignored. */
  local?: boolean;
}

/** invariant: absent fields stay; every update bumps `updatedAt`, unless `keepUpdatedAt` is set. */
export interface SpacePatch {
  /**
   * why: a change made on the owner's behalf, not by them (a description read
   * from the README), leaves the list order as it was.
   */
  keepUpdatedAt?: boolean;
  name?: string;
  description?: string | null;
  /** invariant: sealed; null clears. */
  instructions?: string | null;
  toolConfig?: unknown;
  /** invariant: JSON-serializable; null clears. */
  toolPermissions?: unknown;
  repo?: { provider: string; fullName: string; branch: string | null };
  workspaceId?: string | null;
  /** invariant: null for none of its own. */
  llmModelId?: string | null;
}

export interface SpaceMemoryRecord {
  id: string;
  spaceId: string;
  kind: string;
  /** invariant: sealed, as stored. */
  content: string;
  authorSubject: string | null;
  chatId: string | null;
  createdAt: Date;
}

export type MemoryTarget = { kind: 'all' } | { kind: 'entries'; ids: string[] };

export interface SpaceStore {
  get(spaceId: string): Promise<SpaceRecord | null>;
  /** invariant: most recently updated first, ties by id. */
  listOwned(ownerSubject: string): Promise<SpaceRecord[]>;
  /**
   * invariant: unknown ids are left out. Most recently updated first, or by
   * name ascending with `orderBy: 'name'`; id breaks ties.
   */
  listByIds(spaceIds: string[], options?: { orderBy?: 'updated' | 'name' }): Promise<SpaceRecord[]>;
  /** invariant: unknown ids are left out; only unexpired grants count; by id. */
  withGrantCounts(
    spaceIds: string[]
  ): Promise<{ id: string; name: string; kind: string; grants: number }[]>;
  /** invariant: a new space has no instructions yet. */
  create(space: NewSpace): Promise<string>;
  /** invariant: false when there is no such space. */
  update(spaceId: string, patch: SpacePatch): Promise<boolean>;
  /** invariant: its memory and references cascade; its chats leave it. */
  delete(ownerSubject: string, spaceId: string): Promise<boolean>;
  /** invariant: entries and the summary alike; newest first, ties by id. */
  listMemory(spaceId: string, limit: number): Promise<SpaceMemoryRecord[]>;
  /**
   * invariant: after the append, the space's entries beyond the newest
   * `keep` (ties by id) are dropped.
   */
  appendMemory(entry: {
    spaceId: string;
    content: string;
    authorSubject: string;
    chatId: string | null;
    keep: number;
  }): Promise<string>;

  forgetMemory(spaceId: string, target: MemoryTarget): Promise<number>;
}
