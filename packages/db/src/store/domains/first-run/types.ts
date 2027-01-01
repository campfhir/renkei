/** What first-run setup asks of the store: whether there is anything left to set up. */
export interface FirstRunStore {
  /** Whether an identity provider (the `organization` row of `sign_in_providers`) exists yet. */
  identityProviderConfigured(): Promise<boolean>;
}
