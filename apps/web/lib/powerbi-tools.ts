/**
 * The powerbi_ tools as an org admin sets them up: which group a tool is
 * listed under, and which capability it rides on (an option of
 * lib/powerbi-scopes.ts — the same bundles a person is offered when they
 * connect, so a ceiling built from these always matches a box on their
 * side). Pure data and functions, importable from the setup form.
 *
 * A tool's scopes here are its capability's whole bundle: what Microsoft
 * is asked for when a person grants it. That is never less than what the
 * registration gate checks (lib/mcp-tools/powerbi/scopes.ts);
 * powerbi-tools.test.ts holds the two together.
 */

import {
  POWERBI_SCOPE_OPTIONS,
  POWERBI_REQUIRED_SCOPES,
  shortPowerBiScope,
} from '@/lib/powerbi-scopes';

export interface PowerBiToolGroup {
  id: string;
  label: string;
  /** Said beside the group's name when its tools hand data to the model. */
  flag: string | null;
}

export const POWERBI_TOOL_GROUPS: PowerBiToolGroup[] = [
  { id: 'reports', label: 'Reports', flag: null },
  { id: 'dashboards', label: 'Dashboards', flag: null },
  { id: 'apps', label: 'Apps', flag: null },
  { id: 'models', label: 'Semantic models', flag: 'Returns rows of data' },
];

interface ToolPlacement {
  group: string;
  /** The capability's option id, or null for a tool that needs no Power BI scope. */
  option: string | null;
}

const PLACEMENTS: Record<string, ToolPlacement> = {
  powerbi_check_access: { group: 'reports', option: null },
  powerbi_list_workspaces: { group: 'reports', option: 'Report.Read.All' },
  powerbi_list_reports: { group: 'reports', option: 'Report.Read.All' },
  powerbi_get_report: { group: 'reports', option: 'Report.Read.All' },
  powerbi_get_report_layout: { group: 'reports', option: 'Report.ReadWrite.All' },
  powerbi_list_dashboards: { group: 'dashboards', option: 'Dashboard.Read.All' },
  powerbi_get_dashboard: { group: 'dashboards', option: 'Dashboard.Read.All' },
  powerbi_list_apps: { group: 'apps', option: 'App.Read.All' },
  powerbi_get_app: { group: 'apps', option: 'App.Read.All' },
};

/** A tool nobody placed is a data tool, as the registration gate takes it. */
const UNPLACED: ToolPlacement = { group: 'models', option: 'Dataset.Read.All' };

const placementOf = (tool: string): ToolPlacement => PLACEMENTS[tool] ?? UNPLACED;

export const powerbiToolGroup = (tool: string): string => placementOf(tool).group;

/** The scopes a tool asks Microsoft for, as the API names them (resource in front). */
export function powerbiToolScopes(tool: string): string[] {
  const { option } = placementOf(tool);
  return POWERBI_SCOPE_OPTIONS.find((candidate) => candidate.id === option)?.scopes ?? [];
}

/** Whether a tool starts on in a registration never saved: data tools start off. */
export function powerbiToolDefaultOn(tool: string): boolean {
  const { option } = placementOf(tool);
  if (option === null) return true;
  return (
    POWERBI_SCOPE_OPTIONS.find((candidate) => candidate.id === option)?.defaultChecked ?? false
  );
}

/** The ceiling for a set of tools left on: their scopes and the sign-in ones, each once. */
export function powerbiCeilingFor(tools: readonly string[]): string {
  return [...new Set([...tools.flatMap(powerbiToolScopes), ...POWERBI_REQUIRED_SCOPES])].join(' ');
}

/** What an admin should know about a scope before adding it, by its short name. */
export const POWERBI_SCOPE_NOTES: Record<string, string> = {
  'Report.ReadWrite.All': 'Microsoft words this as read and write. Renkei only reads with it.',
};

export { shortPowerBiScope };
