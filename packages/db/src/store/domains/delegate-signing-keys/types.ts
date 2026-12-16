/**
 * security: one row. The Ed25519 public half is in the clear and the private
 * half sealed under the org secrets key; it is stored and returned sealed.
 */
export interface DelegateSigningKeyRecord {
  publicKey: string;
  sealedPrivateKey: string;
}

export interface DelegateSigningKeyStore {
  /** invariant: null before the first delegate made one. */
  find(): Promise<DelegateSigningKeyRecord | null>;
  /** invariant: two boots racing keep the first; true when written. */
  insertIfAbsent(key: DelegateSigningKeyRecord): Promise<boolean>;
}
