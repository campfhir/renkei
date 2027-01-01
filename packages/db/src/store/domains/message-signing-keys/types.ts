/**
 * The keys the app signs with as a client of another service
 * (message_signing_keys): the public half as a JWK, the private half
 * sealed under the org secrets key — stored and returned sealed.
 */
export interface MessageSigningKeyRecord {
  kid: string;
  /** The public half, as it is published. */
  publicJwk: unknown;
  sealedPrivateKey: string;
  createdBy: string;
  createdAt: Date;
  /** It may sign from here on; before, it is only published. */
  signsFrom: Date;
  /** It neither signs nor is published after this. */
  expiresAt: Date;
}

export interface NewMessageSigningKey {
  kid: string;
  publicJwk: unknown;
  sealedPrivateKey: string;
  createdBy: string;
  createdAt: Date;
  signsFrom: Date;
  expiresAt: Date;
}

export interface MessageSigningKeyStore {
  /** Every key, the newest first (ties by kid). */
  list(): Promise<MessageSigningKeyRecord[]>;
  add(key: NewMessageSigningKey): Promise<void>;
  /** Take a key away; false when there was none by that kid. */
  remove(kid: string): Promise<boolean>;
  /** Take away every key that expired at or before `now`; how many went. */
  removeExpired(now: Date): Promise<number>;
}
