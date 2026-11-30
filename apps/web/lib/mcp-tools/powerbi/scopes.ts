/**
 * Which delegated Power BI scope each powerbi_ tool stands on, by the short
 * names a Power BI token carries (lib/powerbi-scopes.ts shortens the
 * requested ones to match). withScopeGate filters at REGISTRATION with AND
 * semantics, so a tool whose scopes the grant lacks never appears.
 *
 * Power BI takes ReadWrite wherever it takes Read, and exporting a
 * report's file wants ReadWrite (or Read on both the report and its
 * model), so the layout tool stands on Report.ReadWrite.All.
 *
 * The `default:` branch is load-bearing: a new tool nobody mapped stands
 * on the data scope, which is off unless an org admin ticked it — it can
 * only hide the tool, never under-gate it.
 */
export function powerbiScopeFor(toolName: string): string[] {
  switch (toolName) {
    case 'powerbi_check_access':
      return [];

    case 'powerbi_list_workspaces':
      return ['Workspace.Read.All'];

    case 'powerbi_list_reports':
    case 'powerbi_get_report':
      return ['Workspace.Read.All', 'Report.Read.All'];

    case 'powerbi_get_report_layout':
      return ['Workspace.Read.All', 'Report.ReadWrite.All'];

    case 'powerbi_list_dashboards':
    case 'powerbi_get_dashboard':
      return ['Workspace.Read.All', 'Dashboard.Read.All'];

    case 'powerbi_list_apps':
    case 'powerbi_get_app':
      return ['App.Read.All'];

    case 'powerbi_list_semantic_models':
    case 'powerbi_describe_semantic_model':
    case 'powerbi_query_semantic_model':
    case 'powerbi_show_visual':
      return ['Workspace.Read.All', 'Dataset.Read.All'];

    default:
      return ['Workspace.Read.All', 'Dataset.Read.All'];
  }
}
