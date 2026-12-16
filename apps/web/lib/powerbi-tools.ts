/**
 * why: which capability a tool stands on is worked out from its
 * registration gate, like every connector's
 * (app/(app)/admin/connectors/forms/tool-setup.model.ts); only the
 * headings are Power BI's own, since its capabilities are not grouped the
 * way its tools read.
 */

const REPORTS = 'Reports';
const DASHBOARDS = 'Dashboards';
const APPS = 'Apps';
const MODELS = 'Semantic models';

const GROUP_OF: Record<string, string> = {
  powerbi_check_access: REPORTS,
  powerbi_list_workspaces: REPORTS,
  powerbi_list_reports: REPORTS,
  powerbi_get_report: REPORTS,
  powerbi_get_report_layout: REPORTS,
  powerbi_list_dashboards: DASHBOARDS,
  powerbi_get_dashboard: DASHBOARDS,
  powerbi_list_apps: APPS,
  powerbi_get_app: APPS,
};

/** invariant: a tool nobody placed is a data tool, as the registration gate takes it. */
export const powerbiToolGroup = (tool: string): string => GROUP_OF[tool] ?? MODELS;

export const POWERBI_GROUP_FLAGS: Record<string, string> = {
  [MODELS]: 'Returns rows of data',
};

/** invariant: keyed by the scope's short name. */
export const POWERBI_SCOPE_NOTES: Record<string, string> = {
  'Report.ReadWrite.All': 'Microsoft words this as read and write. Renkei only reads with it.',
};
