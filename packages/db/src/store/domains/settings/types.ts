/** invariant: one JSON value per key. @renkei/settings parses them. */
export interface SettingsStore {
  all(): Promise<Map<string, unknown>>;
  /** invariant: undefined when the key has never been set. */
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}
