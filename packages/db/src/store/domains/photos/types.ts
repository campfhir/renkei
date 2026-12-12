/**
 * Photos: the picture a bot's owner chose for the bot, and the one a
 * person chose for themselves (migration 235). One photo each, kept as
 * base64 beside what it belongs to.
 */

/** Whose photo it is: a bot's, by its id, or a person's, by their subject. */
export type PhotoOwner = { kind: 'agent'; id: string } | { kind: 'person'; id: string };

export interface PhotoRecord {
  contentType: string;
  /** The picture's bytes, base64. */
  data: string;
  /** ISO time it was last set. */
  updatedAt: string;
}

/** That an owner has a photo, and when it was last set: what a page needs to ask for it. */
export interface PhotoVersion {
  kind: PhotoOwner['kind'];
  id: string;
  updatedAt: string;
}

export interface PhotoStore {
  /** The owner's photo, or null when they have none. */
  get(owner: PhotoOwner): Promise<PhotoRecord | null>;
  /**
   * Sets the owner's photo, in place of any they had. False when the
   * owner is a bot that does not exist; a person needs no row elsewhere.
   */
  set(owner: PhotoOwner, photo: { contentType: string; data: string }): Promise<boolean>;
  /** Takes the owner's photo away. False when they had none. */
  remove(owner: PhotoOwner): Promise<boolean>;
  /** Everyone and every bot with a photo: bots first, each kind by id. */
  listVersions(): Promise<PhotoVersion[]>;
}
