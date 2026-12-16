/**
 * security: a person's chat memory (chat_user_memories, migration 095), entries
 * and one summary, is sealed under the person's own key. The store keeps the
 * sealed text; the delegate opens it (apps/web/lib/chat/user-memory.ts).
 */

export interface UserMemoryRecord {
  id: string;
  ownerSubject: string;
  kind: string;
  /** invariant: sealed, as stored. */
  content: string;
  chatId: string | null;
  createdAt: Date;
}

export interface UserMemoryStore {
  /** invariant: entries and summary together, newest first (ties by id). */
  list(ownerSubject: string, limit: number): Promise<UserMemoryRecord[]>;
  /**
   * invariant: after the append, the person's entries beyond the newest `keep`
   * (ties by id) are dropped. Returns the new entry's id.
   */
  append(entry: {
    ownerSubject: string;
    content: string;
    chatId: string | null;
    keep: number;
  }): Promise<string>;
  /** invariant: never changes the summary; returns whether a row changed. */
  edit(ownerSubject: string, id: string, content: string): Promise<boolean>;

  forget(
    ownerSubject: string,
    target: { kind: 'all' } | { kind: 'entries'; ids: string[] }
  ): Promise<number>;
}
