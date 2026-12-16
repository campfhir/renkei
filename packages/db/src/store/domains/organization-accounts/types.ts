/**
 * invariant: an organization account (`organization_accounts`, migration
 * 231) is a service account an admin signed in for the people and groups
 * named on the row. Who may use one, and what its ceiling lets through, is
 * the caller's rule; the store keeps the rows.
 */

export type OrganizationAccountProduct =
  'jira' | 'jsm' | 'confluence' | 'salesforce' | 'sharepoint';

/** invariant: the most anything may do through an account: read, or make changes too. */
export type OrganizationAccountCeiling = 'read' | 'write';

export interface OrganizationAccountRecord {
  id: string;
  product: OrganizationAccountProduct;
  /** invariant: the Salesforce org the account is in; null for the other products. */
  connectorKey: string | null;
  name: string;
  ceiling: OrganizationAccountCeiling;
  /** invariant: the people who may use it, by subject, ascending. */
  subjects: string[];
  /** invariant: the identity-provider groups whose members may use it, ascending. */
  groups: string[];
  /** invariant: the grant behind it once the service account is signed in; both null until then. */
  provider: string | null;
  providerAccountId: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrganizationAccountInput {
  product: OrganizationAccountProduct;
  connectorKey: string | null;
  name: string;
  ceiling: OrganizationAccountCeiling;
  subjects: string[];
  groups: string[];
  createdBy: string;
}

/** invariant: a key left out stays as it is. */
export interface OrganizationAccountPatch {
  name?: string;
  ceiling?: OrganizationAccountCeiling;
  subjects?: string[];
  groups?: string[];
}

export interface OrganizationAccountStore {
  /** invariant: by product, then name (case ignored), then id. */
  list(): Promise<OrganizationAccountRecord[]>;
  /** invariant: by name (case ignored), then id. */
  listForProduct(product: OrganizationAccountProduct): Promise<OrganizationAccountRecord[]>;
  get(id: string): Promise<OrganizationAccountRecord | null>;
  /**
   * invariant: the account starts not signed in; the string is its new id.
   * A second account of the product with the same name, whatever its case,
   * is refused (23505).
   */
  create(account: OrganizationAccountInput): Promise<string>;
  /** invariant: `updatedAt` is touched; false when there is no such account. */
  update(id: string, patch: OrganizationAccountPatch): Promise<boolean>;
  /**
   * invariant: both null records that the service account is signed out;
   * false when there is no such account.
   */
  setGrant(id: string, provider: string | null, providerAccountId: string | null): Promise<boolean>;
  /** invariant: the number is how many went. The account's grant is the caller's to delete. */
  delete(id: string): Promise<number>;
}
