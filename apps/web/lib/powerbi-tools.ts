/**
 * The powerbi_ tools as an org admin's setup page lists them: the heading
 * a tool sits under, what is said beside a heading, and what an admin
 * should know about a scope before adding it in Entra. Which capability a
 * tool stands on is worked out from its registration gate, like every
 * connector's (forms/tool-setup.model.ts); only the headings are Power
 * BI's own, since its capabilities are not grouped the way its tools read.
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

/** A tool nobody placed is a data tool, as the registration gate takes it. */
export const powerbiToolGroup = (tool: string): string => GROUP_OF[tool] ?? MODELS;

/** Said beside a heading whose tools hand data to the model. */
export const POWERBI_GROUP_FLAGS: Record<string, string> = {
  [MODELS]: 'Returns rows of data',
};

/** What an admin should know about a scope before adding it, by its short name. */
export const POWERBI_SCOPE_NOTES: Record<string, string> = {
  'Report.ReadWrite.All': 'Microsoft words this as read and write. Renkei only reads with it.',
};
