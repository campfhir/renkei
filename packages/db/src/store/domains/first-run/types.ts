export interface FirstRunStore {
  /** invariant: an identity provider is an `oidc_config` row. */
  identityProviderConfigured(): Promise<boolean>;
}
