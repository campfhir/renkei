/**
 * The organization's own identity provider: the `organization` row of
 * sign_in_providers, with what only it has (the issuer it is reached at,
 * the claim that carries groups). The client secret is returned
 * and stored as the ciphertext the caller sealed it to. The providers the
 * organization offers beside it are domains/sign-in-providers.
 */
export interface OidcConfigRecord {
  issuer: string;
  clientId: string;
  /** Ciphertext, as stored. */
  clientSecret: string;
  groupsClaim: string | null;
}

/** What a save writes. */
export interface OidcConfigInput {
  issuer: string;
  clientId: string;
  clientSecret: string;
  groupsClaim: string | null;
}

export interface OidcClaimsInput {
  groupsClaim: string | null;
}

export interface OidcConfigStore {
  /** The configuration, or null before first-run setup. */
  get(): Promise<OidcConfigRecord | null>;
  /** Insert unless a configuration exists; true when this call inserted it. */
  createIfAbsent(config: OidcConfigInput): Promise<boolean>;
  /** Insert, or replace the existing configuration's fields. */
  save(config: OidcConfigInput): Promise<void>;
  /** Replace only the groups claim; false when there is no configuration. */
  updateClaims(claims: OidcClaimsInput): Promise<boolean>;
}
