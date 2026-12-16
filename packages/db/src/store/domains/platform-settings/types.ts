/**
 * invariant: platform_settings holds deployment-wide values that belong to
 * no person and no organization setting. Values are stored JSON; whatever
 * is sealed in them stays sealed here.
 *
 * example: the VAPID key pair that signs every push.
 */
export interface PlatformSettingStore {
  get(key: string): Promise<{ value: unknown } | null>;
  /**
   * invariant: a value already under `key` stays, so two processes racing
   * to mint the same value keep whichever landed first. True when this
   * call wrote it.
   */
  insertIfAbsent(key: string, value: unknown): Promise<boolean>;
  /** invariant: the number is how many rows changed (0 when the key has none). */
  update(key: string, value: unknown): Promise<number>;
}
