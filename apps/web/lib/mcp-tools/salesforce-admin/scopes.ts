/**
 * Which Renkei capability each salesforce_admin_ tool stands on
 * (lib/salesforce-admin-scopes.ts). Registration filters against the union
 * of the person's admin connections; each call is checked against the one
 * connection it runs on (salesforce/org-choice.ts).
 */
export function salesforceAdminScopeFor(toolName: string): string[] {
  switch (toolName) {
    // Which orgs exist and which the person connected: no capability needed.
    case 'salesforce_admin_list_orgs':
      return [];

    case 'salesforce_admin_check_access':
    case 'salesforce_admin_describe_object':
    case 'salesforce_admin_get_field':
    case 'salesforce_admin_list_validation_rules':
    case 'salesforce_admin_get_layout':
    case 'salesforce_admin_get_picklist':
    case 'salesforce_admin_get_record_type':
    case 'salesforce_admin_list_report_types':
    case 'salesforce_admin_list_report_folders':
    case 'salesforce_admin_get_report':
      return ['sfa-read'];

    case 'salesforce_admin_list_permission_sets':
    case 'salesforce_admin_list_permission_set_groups':
      return ['sfa-read', 'sfa-permissions'];

    default:
      // A new tool missing its mapping registers for nobody — the loud,
      // fail-closed direction; the registration test names it.
      return ['__unmapped__'];
  }
}
