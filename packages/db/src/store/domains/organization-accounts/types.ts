/**
 * invariant: who may use an organization account, and what its ceiling
 * lets through, is the caller's rule; the store keeps the rows.
 */

export type OrganizationAccountProduct =
  'jira' | 'jsm' | 'confluence' | 'salesforce' | 'sharepoint';

export type OrganizationAccountCeiling = 'read' | 'write';

export interface OrganizationAccountRecord {
  id: string;
  product: OrganizationAccountProduct;
  /** invariant: null for products other than Salesforce. */
  connectorKey: string | null;
  name: string;
  ceiling: OrganizationAccountCeiling;
  /** invariant: ascending. */
  subjects: string[];
  /** invariant: ascending. */
  groups: string[];
  /** invariant: both null until the service account is signed in. */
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
  /** invariant: the account's grant is the caller's to delete. */
  delete(id: string): Promise<number>;
}
