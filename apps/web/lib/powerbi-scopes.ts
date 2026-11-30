/**
 * The Power BI delegated scopes Renkei's Power BI connector uses — all of
 * them to READ: reports, dashboards, apps, and the semantic models behind
 * them. Grouped checkboxes via ScopePicker, the fabric-scopes.ts shape.
 * Pure data, importable from client components; the server config reader
 * re-exports the default.
 *
 * Power BI is its own resource in Entra (https://analysis.windows.net/powerbi/api),
 * so its scopes are named with the resource in front and a token minted
 * for them carries no Graph scope at all — which is why the required set
 * below has no User.Read, as Fabric's has none. Who connected is read
 * from the id_token instead.
 *
 * Power BI's tokens name their scopes without the resource prefix (scp:
 * "Report.Read.All Dashboard.Read.All"); `shortPowerBiScope` makes the two
 * spellings comparable wherever a grant is checked.
 *
 * Reading a model's data is off unless an org admin ticks it: a DAX query
 * returns rows, and what a tool returns goes to the model the person is
 * talking to.
 */

import type { ScopeGroup, ScopeOption } from '@/lib/scope-catalog';

export const POWERBI_RESOURCE = 'https://analysis.windows.net/powerbi/api/';

/** A Power BI scope as the API names it, with the resource in front. */
export const powerbiScope = (name: string): string => `${POWERBI_RESOURCE}${name}`;

/** A scope as Power BI's tokens name it: the resource prefix dropped. */
export function shortPowerBiScope(scope: string): string {
  return scope.startsWith(POWERBI_RESOURCE) ? scope.slice(POWERBI_RESOURCE.length) : scope;
}

export const POWERBI_SCOPE_GROUPS: ScopeGroup[] = [
  { id: 'content', label: 'Reports, dashboards and apps' },
  { id: 'data', label: 'Semantic models and their data' },
];

export const POWERBI_SCOPE_OPTIONS: ScopeOption[] = [
  {
    id: 'Report.Read.All',
    scopes: [powerbiScope('Workspace.Read.All'), powerbiScope('Report.Read.All')],
    label: 'See workspaces, reports and their pages',
    hint:
      'powerbi_list_workspaces, powerbi_list_reports, powerbi_get_report (the report, the ' +
      'semantic model it sits on, and its pages). Only what the person can open in Power BI.',
    userHint:
      'See the Power BI workspaces you belong to, the reports in them and each report’s pages.',
    group: 'content',
    defaultChecked: true,
  },
  {
    id: 'Report.ReadWrite.All',
    scopes: [
      powerbiScope('Workspace.Read.All'),
      powerbiScope('Report.Read.All'),
      powerbiScope('Report.ReadWrite.All'),
    ],
    label: 'Read a report’s visuals and filters',
    hint:
      'powerbi_get_report_layout — what is on each page (visuals and the fields they show) and ' +
      'the filters on the report, its pages and visuals, slicer selections included. Power BI ' +
      'serves this only as the report’s own file, which takes read-and-write permission to ' +
      'export; Renkei never writes with it. The person needs to be allowed to download the ' +
      'report in Power BI.',
    userHint:
      'Read what is on a report’s pages — its visuals, the fields they show and the filters ' +
      'applied. Renkei reads the report’s file for this and never changes a report.',
    group: 'content',
    defaultChecked: true,
  },
  {
    id: 'Dashboard.Read.All',
    scopes: [powerbiScope('Workspace.Read.All'), powerbiScope('Dashboard.Read.All')],
    label: 'See dashboards and their tiles',
    hint:
      'powerbi_list_dashboards, powerbi_get_dashboard (each tile with the report and semantic ' +
      'model it comes from).',
    userHint: 'See your dashboards and the tiles on them.',
    group: 'content',
    defaultChecked: true,
  },
  {
    id: 'App.Read.All',
    scopes: [
      powerbiScope('App.Read.All'),
      powerbiScope('Report.Read.All'),
      powerbiScope('Dashboard.Read.All'),
    ],
    label: 'See installed apps and what is in them',
    hint:
      'powerbi_list_apps, powerbi_get_app (the reports and dashboards of an app the person has ' +
      'installed) — how most people reach reports they do not build.',
    userHint: 'See the Power BI apps you have installed and the reports and dashboards in them.',
    group: 'content',
    defaultChecked: true,
  },
  {
    id: 'Dataset.Read.All',
    scopes: [powerbiScope('Workspace.Read.All'), powerbiScope('Dataset.Read.All')],
    label: 'Describe semantic models and query their data',
    hint:
      'powerbi_list_semantic_models, powerbi_describe_semantic_model (tables, columns, measures, ' +
      'relationships, parameters, last refresh), powerbi_query_semantic_model (a DAX query, ' +
      'as the person, with their row-level security) and powerbi_show_visual (a query shown in ' +
      'the chat as a chart or table). This one returns ROWS OF DATA to the ' +
      'model the person is talking to, so it starts off. Needs the Power BI tenant setting ' +
      '“Dataset Execute Queries REST API” and Build permission on the semantic model.',
    userHint:
      'See what your semantic models hold — tables, columns and measures — and run queries ' +
      'against them as you. Query results are data from your models, sent to the AI model you ' +
      'are talking to.',
    group: 'data',
    defaultChecked: false,
  },
];

/**
 * Always requested, never a choice: identity claims for the callback and
 * offline_access for a refresh token. No User.Read — see the header.
 */
export const POWERBI_REQUIRED_SCOPES = ['openid', 'profile', 'email', 'offline_access'];

/** The ceiling a registration starts with: every option ticked by default. */
export const DEFAULT_POWERBI_SCOPES = [
  ...new Set([
    ...POWERBI_SCOPE_OPTIONS.filter((option) => option.defaultChecked).flatMap(
      (option) => option.scopes
    ),
    ...POWERBI_REQUIRED_SCOPES,
  ]),
].join(' ');
