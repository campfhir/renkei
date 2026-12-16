/**
 * invariant: one photo per bot and per person, kept as base64 beside what
 * it belongs to.
 */

/** invariant: `id` is a bot's id or a person's subject. */
export type PhotoOwner = { kind: 'agent'; id: string } | { kind: 'person'; id: string };

export interface PhotoRecord {
  contentType: string;
  /** invariant: base64. */
  data: string;
  /** invariant: ISO time. */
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
