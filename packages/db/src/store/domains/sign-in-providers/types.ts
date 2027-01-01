/**
 * The organization's registration with a provider people may sign in
 * through (sign_in_providers: one row per provider). Its own identity
 * provider is the row `organization`, which has an issuer and claims the
 * others do not and is written through domains/oidc-config; it is listed
 * here with the rest, and this domain's writes leave it alone. The client
 * secret is returned and stored as the ciphertext the caller sealed it to.
 */
export interface SignInProviderRecord {
  provider: string;
  clientId: string;
  /** Ciphertext, as stored. */
  clientSecret: string;
  enabled: boolean;
  /** Where the provider is reached: the organization's own only. */
  issuer: string | null;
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
  /** Every registration, the organization's own first, then by provider name. */
  list(): Promise<SignInProviderRecord[]>;
  get(provider: string): Promise<SignInProviderRecord | null>;
  /**
   * Register a provider, or replace its registration. False, and nothing
   * written, when there is no registration yet and no secret was given, or
   * for the organization's own.
   */
  save(registration: SignInProviderInput): Promise<boolean>;
  /** Forget a registration; false when there was none, or for the organization's own. */
  remove(provider: string): Promise<boolean>;
}
