/**
 * invariant: oidc_config holds one row at most, held by a unique index on a
 * constant. The client secret is returned and stored as the ciphertext the
 * caller sealed it to.
 */
export interface OidcConfigRecord {
  issuer: string;
  clientId: string;
  /** invariant: ciphertext, as stored. */
  clientSecret: string;
  roleClaim: string | null;
  operatorIdpValue: string | null;
  userIdpValue: string | null;
  groupsClaim: string | null;
}

/**
 * invariant: `roleClaim` left undefined writes NULL on a first insert and
 * leaves the stored claim alone on a replace, the way the upsert this
 * replaced behaved.
 */
export interface OidcConfigInput {
  id: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  roleClaim?: string;
  operatorIdpValue: string | null;
  userIdpValue: string | null;
  groupsClaim: string | null;
}

export interface OidcClaimsInput {
  roleClaim: string | null;
  operatorIdpValue: string | null;
  userIdpValue: string | null;
  groupsClaim: string | null;
}

export interface OidcConfigStore {
  /** invariant: null before first-run setup. */
  get(): Promise<OidcConfigRecord | null>;
  /** invariant: true when this call inserted it. */
  createIfAbsent(config: OidcConfigInput): Promise<boolean>;
  /** invariant: a replace keeps the existing configuration's id. */
  save(config: OidcConfigInput): Promise<void>;
  /** invariant: false when there is no configuration. */
  updateClaims(claims: OidcClaimsInput): Promise<boolean>;

  getRoleMapping(idpRole: string): Promise<string | null>;
  /** invariant: an existing mapping of the same IdP role is replaced. */
  setRoleMapping(mapping: { id: string; idpRole: string; renkeiRole: string }): Promise<void>;
}
