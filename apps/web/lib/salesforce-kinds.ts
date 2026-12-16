/**
 * why: the two Salesforce connector types, CRM (`salesforce`) and admin
 * (`salesforce-admin`), are data so that one set of helpers, routes and forms
 * serves both. They differ only in what a kind holds; one connector per org,
 * the My Domain checks and host pinning are the same
 * (docs/salesforce-connectors-design.md).
 *
 * invariant: no server imports, so the admin form and the cards can take a
 * kind too.
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';
import {
  ALL_SALESFORCE_SCOPES,
  DEFAULT_SALESFORCE_SCOPES,
  SALESFORCE_SCOPE_GROUPS,
  SALESFORCE_SCOPE_OPTIONS,
  usableSalesforceCeiling,
} from '@/lib/salesforce-scopes';
import {
  ALL_SALESFORCE_ADMIN_SCOPES,
  DEFAULT_SALESFORCE_ADMIN_SCOPES,
  SALESFORCE_ADMIN_SCOPE_GROUPS,
  SALESFORCE_ADMIN_SCOPE_OPTIONS,
  usableSalesforceAdminCeiling,
} from '@/lib/salesforce-admin-scopes';

export type SalesforceKindKey = 'salesforce' | 'salesforce-admin';

export interface SalesforceKind {
  /**
   * invariant: also the connector config row's key and the catalog's
   * capability key.
   */
  key: SalesforceKindKey;
  /** invariant: the provider in provider_grants. */
  provider: string;
  /** example: "Salesforce", "Salesforce Admin". */
  label: string;
  /**
   * invariant: connect and disconnect are
   * `${apiBase}/<connector>/authorize|grant`.
   */
  apiBase: string;
  adminApi: string;
  scopeGroups: ScopeGroup[];
  scopeOptions: ScopeOption[];
  allScopes: string[];
  /** invariant: space-separated. */
  defaultScopes: string;
  ceiling(stored: string | null | undefined): string[];
}

export const SALESFORCE_CRM_KIND: SalesforceKind = {
  key: 'salesforce',
  provider: 'salesforce',
  label: 'Salesforce',
  apiBase: '/api/salesforce',
  adminApi: '/api/admin/connectors/salesforce',
  scopeGroups: SALESFORCE_SCOPE_GROUPS,
  scopeOptions: SALESFORCE_SCOPE_OPTIONS,
  allScopes: ALL_SALESFORCE_SCOPES,
  defaultScopes: DEFAULT_SALESFORCE_SCOPES,
  ceiling: usableSalesforceCeiling,
};

export const SALESFORCE_ADMIN_KIND: SalesforceKind = {
  key: 'salesforce-admin',
  provider: 'salesforce-admin',
  label: 'Salesforce Admin',
  apiBase: '/api/salesforce-admin',
  adminApi: '/api/admin/connectors/salesforce-admin',
  scopeGroups: SALESFORCE_ADMIN_SCOPE_GROUPS,
  scopeOptions: SALESFORCE_ADMIN_SCOPE_OPTIONS,
  allScopes: ALL_SALESFORCE_ADMIN_SCOPES,
  defaultScopes: DEFAULT_SALESFORCE_ADMIN_SCOPES,
  ceiling: usableSalesforceAdminCeiling,
};

export function salesforceKindOfProvider(provider: string): SalesforceKind | null {
  if (provider === SALESFORCE_CRM_KIND.provider) return SALESFORCE_CRM_KIND;
  if (provider === SALESFORCE_ADMIN_KIND.provider) return SALESFORCE_ADMIN_KIND;
  return null;
}
