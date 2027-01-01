/**
 * The organization's registration with a provider people may sign in
 * through beside its own (sign_in_providers: one row per provider). The
 * client secret is returned and stored as the ciphertext the caller
 * sealed it to.
 */
export interface SignInProviderRecord {
  provider: string;
  clientId: string;
  /** Ciphertext, as stored. */
  clientSecret: string;
  enabled: boolean;
  updatedAt: Date;
}

export interface SignInProviderInput {
  provider: string;
  clientId: string;
  /** Ciphertext. Undefined keeps the stored secret; a first save needs one. */
  clientSecret?: string;
  enabled: boolean;
  at: Date;
}

export interface SignInProviderStore {
  /** Every registration, by provider name. */
  list(): Promise<SignInProviderRecord[]>;
  get(provider: string): Promise<SignInProviderRecord | null>;
  /**
   * Register a provider, or replace its registration. False, and nothing
   * written, when there is no registration yet and no secret was given.
   */
  save(registration: SignInProviderInput): Promise<boolean>;
  /** Forget a registration; false when there was none. */
  remove(provider: string): Promise<boolean>;
}
