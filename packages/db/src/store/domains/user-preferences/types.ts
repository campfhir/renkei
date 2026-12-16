/**
 * invariant: one JSON value per (subject, key). The value comes back as it was
 * stored (an object stays an object), and its shape is the caller's to check:
 * @renkei/user-prefs parses every read.
 */
export interface UserPreferenceStore {
  /** invariant: undefined when the person has never saved this key. */
  get(subject: string, key: string): Promise<unknown>;
  set(subject: string, key: string, value: unknown): Promise<void>;
  /**
   * invariant: one atomic write. Fields named replace their stored value whole;
   * fields not named stay as stored. A key never saved, or one holding
   * something other than an object, becomes just the patch. The same patch
   * twice leaves the same value, and patches naming different fields never undo
   * each other.
   */
  merge(subject: string, key: string, patch: Record<string, unknown>): Promise<void>;
  /** invariant: afterwards the key reads as never set; a key never saved is left alone. */
  delete(subject: string, key: string): Promise<void>;
  /** invariant: ordered by key. */
  listBySubject(subject: string): Promise<{ key: string; value: unknown }[]>;
  /** invariant: ordered by subject. */
  listByKey(key: string): Promise<{ subject: string; value: unknown }[]>;
}
