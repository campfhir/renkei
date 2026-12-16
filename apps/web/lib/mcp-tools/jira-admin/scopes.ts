/**
 * vendor: Atlassian refuses a call missing any scope its endpoint documents
 * (docs/jira-cloud-rest-api-open-api-spec.json), so each jira_admin_ tool
 * stands on every scope its calls document. Classic scopes are coarse:
 * reading a field's contexts or a space's schemes already takes
 * manage:jira-configuration, reading a screen's tabs takes
 * manage:jira-project, and Plans reads take read:jira-work.
 *
 * invariant: registration filters against the grant via withScopeGate (AND
 * semantics), so an org that unticked a bundle (lib/atlassian-scopes.ts's
 * ATLASSIAN_ADMIN_SCOPE_OPTIONS) never sees the tools that needed it.
 */
export function jiraAdminScopeFor(toolName: string): string[] {
  switch (toolName) {
    // vendor: /myself (read:jira-user); /mypermissions and project search (read:jira-work).
    case 'jira_admin_check_access':
      return ['read:jira-user', 'read:jira-work'];

    // why: calls /field/search.
    case 'jira_admin_list_fields':
      return ['read:jira-work'];

    // why: calls /field/search and /issuetype to name things, contexts and
    // options to describe them.
    case 'jira_admin_get_field':
      return ['read:jira-work', 'manage:jira-configuration'];

    // why: reads the project and its roles and permission/notification schemes
    // (read:jira-work); the work type, workflow, screen and field
    // configuration schemes (manage:jira-configuration).
    case 'jira_admin_get_space_configuration':
      return ['read:jira-work', 'manage:jira-configuration'];

    // vendor: the Plans API takes read:jira-work only; Jira checks Administer
    // Jira. A plan's lead is named through /user (read:jira-user).
    case 'jira_admin_list_plans':
      return ['read:jira-work'];
    case 'jira_admin_get_plan':
      return ['read:jira-user', 'read:jira-work'];

    // why: templates read a space in full: the project, its roles and its
    // permission, notification and security schemes (read:jira-work), and
    // its work type, screen, workflow and field configuration schemes
    // (manage:jira-configuration). Listing and deleting touch only Renkei's
    // table, but live and die with saving.
    case 'jira_admin_save_space_template':
    case 'jira_admin_list_space_templates':
    case 'jira_admin_delete_space_template':
    case 'jira_admin_compare_space_to_template':
      return ['read:jira-work', 'manage:jira-configuration'];

    // why: screens read the space (read:jira-work), the scheme lookups that find
    // who else shows a screen (manage:jira-configuration), and the screens, tabs
    // and fields themselves (manage:jira-project).
    case 'jira_admin_get_space_screens':
      return ['read:jira-work', 'manage:jira-configuration', 'manage:jira-project'];

    // why: automation runs on the person's Atlassian API token (index.ts offers
    // the tools only once one is saved); this grant names spaces and issues
    // by key (read:jira-work) and nothing more.
    case 'jira_admin_list_automation_rules':
    case 'jira_admin_get_automation_rule':
      return ['read:jira-work'];

    // why: a tool nobody mapped stands on the whole admin set: registering it
    // for less could only produce 401s.
    default:
      return ['read:jira-work', 'manage:jira-configuration', 'manage:jira-project'];
  }
}
