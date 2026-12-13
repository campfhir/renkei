/**
 * The organization's own connector accounts (`organization_accounts`,
 * migration 231): a service account an admin signed in for the people
 * and groups named on the row. Who may use one, and what its ceiling
 * lets through, is the caller's rule; the store keeps the rows.
 */

/** Which connector an account is an account of. */
export type OrganizationAccountProduct =
  'jira' | 'jsm' | 'confluence' | 'salesforce' | 'sharepoint';

/** The most anything may do through an account: read, or make changes too. */
export type OrganizationAccountCeiling = 'read' | 'write';

export interface OrganizationAccountRecord {
  id: string;
  product: OrganizationAccountProduct;
  /** The Salesforce org the account is in; null for the other products. */
  connectorKey: string | null;
  name: string;
  ceiling: OrganizationAccountCeiling;
  /** The people who may use it, by subject, ascending. */
  subjects: string[];
  /** The identity-provider groups whose members may use it, ascending. */
  groups: string[];
  /** The grant behind it once the service account is signed in; both null until then. */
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

/** What an admin may change afterwards; a key left out stays as it is. */
export interface OrganizationAccountPatch {
  name?: string;
  ceiling?: OrganizationAccountCeiling;
  subjects?: string[];
  groups?: string[];
}

export interface OrganizationAccountStore {
  /** Every account, by product, then name (case ignored), then id. */
  list(): Promise<OrganizationAccountRecord[]>;
  /** One product's accounts, by name (case ignored), then id. */
  listForProduct(product: OrganizationAccountProduct): Promise<OrganizationAccountRecord[]>;
  get(id: string): Promise<OrganizationAccountRecord | null>;
  /**
   * Add an account, not yet signed in; the new id. A second account of the
   * product with the same name, whatever its case, is refused (23505).
   */
  create(account: OrganizationAccountInput): Promise<string>;
  /** Change what the patch names and touch `updatedAt`; false when there is no such account. */
  update(id: string, patch: OrganizationAccountPatch): Promise<boolean>;
  /**
   * Record the grant the service account's sign-in made, or (both null)
   * that it is signed out; false when there is no such account.
   */
  setGrant(id: string, provider: string | null, providerAccountId: string | null): Promise<boolean>;
  /** Delete the account row; how many went. Its grant is the caller's to delete. */
  delete(id: string): Promise<number>;
}
