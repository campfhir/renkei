/**
 * Renkei's own capability bundles for the Salesforce admin connector
 * (docs/salesforce-connectors-design.md, "Admin scope picker"), the same
 * bookkeeping as lib/salesforce-scopes.ts: Salesforce's `api` scope cannot
 * tell reading the org's setup from changing it, so these name nothing
 * Salesforce reads. They are what requested_scopes records and what the
 * tool gate (mcp-tools/salesforce-admin/scopes.ts) narrows by; the person's
 * own Salesforce permissions still decide every call. The connector only
 * reads: an org is changed through a code space and its pipeline
 * (docs/salesforce-ci-design.md).
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

export const SALESFORCE_ADMIN_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'read', label: 'Reading the org’s setup' },
  { id: 'access', label: 'Access' },
];

export const SALESFORCE_ADMIN_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'sfa-read',
    scopes: ['sfa-read'],
    label: 'Read org configuration',
    hint:
      'salesforce_admin_check_access, salesforce_admin_describe_object, salesforce_admin_get_field, ' +
      'salesforce_admin_list_validation_rules, salesforce_admin_get_picklist, ' +
      'salesforce_admin_get_record_type, salesforce_admin_get_layout, ' +
      'salesforce_admin_list_report_types, salesforce_admin_list_report_folders, ' +
      'salesforce_admin_get_report — objects, fields, picklists and their value sets, ' +
      'record types, layouts, validation rules, where a field is used, report types and their ' +
      'columns, report folders and how a report is built, as the person can see them in Setup.',
    userHint:
      'Read how the org is built — objects, fields, picklists, record types, layouts, validation rules, where a field is used, report types and report folders.',
    group: 'read',
    defaultChecked: true,
  },
  {
    id: 'sfa-permissions',
    scopes: ['sfa-permissions'],
    label: 'Read permission sets',
    hint:
      'salesforce_admin_list_permission_sets, salesforce_admin_list_permission_set_groups — what ' +
      'each permission set and profile grants (object, field and tab access, apps, system ' +
      'permissions, login hours), which groups a set is in, and which profiles may use a record type.',
    userHint: 'Read what permission sets, permission set groups and profiles grant.',
    group: 'access',
    defaultChecked: true,
  },
];

export const ALL_SALESFORCE_ADMIN_SCOPES = [
  ...new Set(SALESFORCE_ADMIN_SCOPE_OPTIONS.flatMap((option) => option.scopes)),
];

export const DEFAULT_SALESFORCE_ADMIN_SCOPES = [
  ...new Set(
    SALESFORCE_ADMIN_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    )
  ),
].join(' ');

/** The stored ceiling, kept to known capabilities; the defaults when nothing usable is stored. */
export function usableSalesforceAdminCeiling(stored: string | null | undefined): string[] {
  const known = new Set(ALL_SALESFORCE_ADMIN_SCOPES);
  const usable = (stored ?? '').split(/\s+/).filter((scope) => known.has(scope));
  return usable.length > 0 ? [...new Set(usable)] : DEFAULT_SALESFORCE_ADMIN_SCOPES.split(' ');
}
