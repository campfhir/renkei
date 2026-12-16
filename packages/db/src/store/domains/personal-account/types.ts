/** security: a grant's scopes are read from the plaintext column, never its tokens. */
export interface GrantScopesRecord {
  provider: string;
  providerAccountId: string;
  /** invariant: null when the provider never reported what it granted. */
  grantedScopes: string[] | null;
}

export interface OwnedAgentName {
  id: string;
  name: string;
}

export interface PersonalAccountStore {
  /** invariant: by provider then account id. */
  grantScopes(subject: string, providers: string[]): Promise<GrantScopesRecord[]>;
  /** invariant: the lowest account id, if the person has several grants for `provider`. */
  providerAccountId(subject: string, provider: string): Promise<string | null>;
  /** invariant: by name (ties by id). */
  ownedAgentNames(subject: string): Promise<OwnedAgentName[]>;
}
