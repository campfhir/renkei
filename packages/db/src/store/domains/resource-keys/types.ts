/**
 * invariant: one key row per resource (resource_keys, resource_key_grants;
 * migrations 133, 138) and its wrappings, each under some holder's key.
 *
 * security: everything is stored and returned as ciphertext.
 * @renkei/user-keys mints, wraps and opens.
 */

export interface ResourceKeyWrappingRecord {
  resourceKeyId: string;
  /** invariant: one of user, automation, public, resource. */
  holderKind: string;
  /** invariant: a subject, or for `resource` the parent key's id. */
  holder: string;
  wrappedKey: string;
}

export interface ResourceKeyWrappingInput {
  resourceKeyId: string;
  holderKind: string;
  holder: string;
  wrappedKey: string;
  kekVersion: number;
  grantedBy: string | null;
}

export interface ResourceKeyHolderRecord {
  holderKind: string;
  holder: string;
  grantedBy: string | null;
  kekVersion: number;
}

export interface ResourceKeyStore {
  find(kind: string, resourceId: string): Promise<string | null>;
  /** invariant: resources without a key are left out; by resource id, ties by key id. */
  findMany(kind: string, resourceIds: string[]): Promise<{ id: string; resourceId: string }[]>;
  /** invariant: answers the new id, or null when a key row was already there. */
  insertIfAbsent(kind: string, resourceId: string): Promise<string | null>;
  /** invariant: its wrappings cascade. */
  delete(kind: string, resourceId: string): Promise<number>;
  /** invariant: by key id, holder kind, then holder. */
  wrappings(keyIds: string[]): Promise<ResourceKeyWrappingRecord[]>;

  holdsWrapping(keyId: string, holder: string, holderKinds: string[]): Promise<boolean>;

  upsertWrapping(wrapping: ResourceKeyWrappingInput): Promise<void>;
  /** invariant: one wrapping per (key, kind, holder); true when written. */
  insertWrappingIfAbsent(wrapping: ResourceKeyWrappingInput): Promise<boolean>;

  deleteWrappings(keyId: string, holder: string, holderKinds: string[]): Promise<number>;
  /** invariant: oldest first, ties by holder kind, then holder. */
  holders(keyId: string): Promise<ResourceKeyHolderRecord[]>;
  /**
   * invariant: null when the resource has no key; `wrappedKey` null when the
   * holder holds no wrapping of that kind.
   */
  findWithWrapping(
    kind: string,
    resourceId: string,
    holderKind: string,
    holder: string
  ): Promise<{ id: string; wrappedKey: string | null } | null>;
  /**
   * invariant: only the keys of a chat, space, prompt library, artifact or
   * project whose resource no longer exists go. Keys of other kinds stay.
   */
  pruneOrphans(): Promise<number>;
}
