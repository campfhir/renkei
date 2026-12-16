/**
 * invariant: a photo is the picture a bot's owner chose for the bot, or
 * the one a person chose for themselves (migration 235). One photo each,
 * kept as base64 beside what it belongs to.
 */

/** invariant: `id` is a bot's id or a person's subject. */
export type PhotoOwner = { kind: 'agent'; id: string } | { kind: 'person'; id: string };

export interface PhotoRecord {
  contentType: string;
  /** invariant: the picture's bytes, base64. */
  data: string;
  /** invariant: ISO time it was last set. */
  updatedAt: string;
}

/** why: that an owner has a photo, and when it was last set, is what a page needs to ask for it. */
export interface PhotoVersion {
  kind: PhotoOwner['kind'];
  id: string;
  updatedAt: string;
}

export interface PhotoStore {
  get(owner: PhotoOwner): Promise<PhotoRecord | null>;
  /**
   * invariant: false when the owner is a bot that does not exist; a person
   * needs no row elsewhere.
   */
  set(owner: PhotoOwner, photo: { contentType: string; data: string }): Promise<boolean>;
  /** invariant: false when they had none. */
  remove(owner: PhotoOwner): Promise<boolean>;
  /** invariant: bots first, each kind by id. */
  listVersions(): Promise<PhotoVersion[]>;
}
