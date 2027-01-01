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
}

export interface NewMessageSigningKey {
  kid: string;
  publicJwk: unknown;
  sealedPrivateKey: string;
  createdBy: string;
  createdAt: Date;
}

export interface MessageSigningKeyStore {
  /** Every key, the newest first (ties by kid): the first is the one that signs. */
  list(): Promise<MessageSigningKeyRecord[]>;
  add(key: NewMessageSigningKey): Promise<void>;
  /** Take a key away; false when there was none by that kid. */
  remove(kid: string): Promise<boolean>;
}
