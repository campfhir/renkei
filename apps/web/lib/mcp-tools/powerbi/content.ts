/**
 * The powerbi_ reads of what people look at: workspaces, reports and their
 * pages, a report's visuals and filters, dashboards and their tiles, and
 * installed apps. Live calls as the person; nothing indexed, nothing
 * changed.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  MAX_PBIX_BYTES,
  layoutText,
  powerbiBytes,
  readPbixLayout,
  type PowerBiBytes,
} from '@renkei/connector-powerbi';
import type { MCPToolContext } from '../common';
import { POWERBI_SCOPE_OPTIONS, shortPowerBiScope } from '@/lib/powerbi-scopes';
import type { PowerBiAuth } from './powerbi-auth';
import {
  errText,
  logRefusal,
  powerbiListing,
  str,
  textResult,
  type PowerBiAccess,
  type PowerBiCallContext,
} from './client';
import {
  namedOf,
  portalLink,
  resolveApp,
  resolveItem,
  resolveWorkspace,
  scopePath,
  workspaceOf,
  type Named,
  type Workspace,
} from './resolve';

export const workspaceField = z
  .string()
  .min(1)
  .describe(
    'The workspace: its id, or its name exactly as Power BI shows it. "My workspace" is your own.'
  );

/** A report as one line: what it is, and the semantic model it sits on. */
function reportLine(report: Named): string {
  const paginated = str(report.raw.reportType) === 'PaginatedReport';
  const model = str(report.raw.datasetId);
  return (
    `- ${report.name}${paginated ? ' (paginated)' : ''} — id ${report.id}` +
    (model ? `, semantic model ${model}` : '')
  );
}

/** A dashboard's tiles, each with where it comes from. */
function tileLines(tiles: Record<string, unknown>[]): string[] {
  return tiles.map((tile) => {
    const from = [
      str(tile.reportId) ? `report ${str(tile.reportId)}` : '',
      str(tile.datasetId) ? `semantic model ${str(tile.datasetId)}` : '',
    ].filter(Boolean);
    return `- ${str(tile.title) || '(untitled tile)'} — id ${str(tile.id)}${from.length ? `, from ${from.join(', ')}` : ''}`;
  });
}

/**
 * A report's file, with a live connection in place of its data. Power BI
 * will not export some reports that way; those are asked for plainly,
 * within the same size cap.
 */
async function exportReport(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  workspace: Workspace,
  reportId: string
): Promise<PowerBiBytes> {
  const path = `${scopePath(workspace)}/reports/${encodeURIComponent(reportId)}/Export`;
  const options = { accept: 'application/zip, application/octet-stream', maxBytes: MAX_PBIX_BYTES };
  const live = await powerbiBytes(
    access.fetcher,
    access.base,
    'GET',
    `${path}?downloadType=LiveConnect`,
    options
  );
  if (live.ok || live.status === 401 || live.status === 403 || live.status === 429) {
    if (!live.ok) await logRefusal(context, `export of report ${reportId}`, live);
    return live;
  }
  const whole = await powerbiBytes(access.fetcher, access.base, 'GET', path, options);
  if (!whole.ok) await logRefusal(context, `export of report ${reportId}`, whole);
  return whole;
}

export async function registerContentTools(
  server: McpServer,
  context: MCPToolContext,
  auth: PowerBiAuth
): Promise<void> {
  server.registerTool(
    'powerbi_check_access',
    {
      title: 'Power BI · Check access',
      description:
        'Say which Power BI account is connected and what the connection lets Renkei read — ' +
        'reports, their visuals and filters, dashboards, apps, semantic models and their data. ' +
        'Call this first when a Power BI tool is missing or Power BI answers 403.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const held = new Set(context.powerbiScopes ?? []);
      const lines = POWERBI_SCOPE_OPTIONS.map((option) => {
        const has = option.scopes.map(shortPowerBiScope).every((scope) => held.has(scope));
        return `${has ? '✓' : '✗'} ${option.label}`;
      });
      return textResult(
        [
          `Connected to Power BI as ${access.upn || 'an unnamed account'}.`,
          ...lines,
          'Power BI also applies your own access on every call: you see the workspaces you ' +
            'belong to and the apps you installed, reading a report’s visuals and filters needs ' +
            'permission to download it, and querying a semantic model needs Build permission ' +
            'on it. A ✗ is added by reconnecting on the Connectors page, within what your ' +
            'organization allows.',
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_list_workspaces',
    {
      title: 'Power BI · List workspaces',
      description:
        'The Power BI workspaces you belong to, with their ids. `search` narrows by a part of ' +
        'the name. Your own "My workspace" is always there too and is not listed.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        search: z.string().optional().describe('Part of a workspace name, any case.'),
      }),
    },
    async ({ search }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const listed = await powerbiListing(context, access, '/groups');
      if (!listed.ok) return errText(`Could not list workspaces: ${listed.error}`);
      const needle = search?.trim().toLowerCase() ?? '';
      const workspaces = listed.values
        .map(workspaceOf)
        .filter((w) => !needle || w.name.toLowerCase().includes(needle))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (workspaces.length === 0) {
        return textResult(
          needle
            ? `No workspace you belong to matches "${search}".`
            : 'You belong to no shared workspaces; your own is "My workspace".'
        );
      }
      return textResult(
        [
          `${workspaces.length} workspace(s), besides "My workspace":`,
          ...workspaces.map((w) => `- ${w.name} — id ${w.id}`),
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_list_reports',
    {
      title: 'Power BI · List reports in a workspace',
      description:
        'The reports in a workspace, each with its id and the semantic model it sits on. For ' +
        'the reports of an app you installed, use powerbi_get_app.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace: ref }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const listed = await powerbiListing(context, access, `${scopePath(workspace)}/reports`);
      if (!listed.ok) return errText(`Could not list reports: ${listed.error}`);
      const reports = listed.values.map(namedOf).sort((a, b) => a.name.localeCompare(b.name));
      if (reports.length === 0) return textResult(`"${workspace.name}" has no reports.`);
      return textResult(
        [`${reports.length} report(s) in "${workspace.name}":`, ...reports.map(reportLine)].join(
          '\n'
        )
      );
    }
  );

  server.registerTool(
    'powerbi_get_report',
    {
      title: 'Power BI · Get a report',
      description:
        'One report: the semantic model it sits on, its pages in order, and a link to it in ' +
        'Power BI. For what is on the pages and the filters applied, use ' +
        'powerbi_get_report_layout.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        workspace: workspaceField,
        report: z.string().min(1).describe('The report: its id or exact name.'),
      }),
    },
    async ({ workspace: ref, report: reportRef }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const report = await resolveItem(context, access, workspace, 'reports', reportRef);
      if (typeof report === 'string') return errText(report);
      const paginated = str(report.raw.reportType) === 'PaginatedReport';
      const pages = paginated
        ? null
        : await powerbiListing(
            context,
            access,
            `${scopePath(workspace)}/reports/${report.id}/pages`
          );
      const ordered = pages?.ok
        ? pages.values.slice().sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
        : [];
      return textResult(
        [
          `Report "${report.name}"${paginated ? ' (paginated)' : ''} in "${workspace.name}" — id ${report.id}`,
          str(report.raw.description) ? `Description: ${str(report.raw.description)}` : '',
          str(report.raw.datasetId)
            ? `Semantic model: ${str(report.raw.datasetId)}` +
              (str(report.raw.datasetWorkspaceId) &&
              str(report.raw.datasetWorkspaceId) !== workspace.id
                ? ` (in workspace ${str(report.raw.datasetWorkspaceId)})`
                : '')
            : 'No semantic model named.',
          paginated
            ? 'A paginated report has no pages to list.'
            : pages?.ok
              ? ordered.length
                ? `Pages:\n${ordered.map((page) => `- ${str(page.displayName)} — ${str(page.name)}`).join('\n')}`
                : 'No pages.'
              : `Pages could not be listed: ${pages?.error ?? ''}`,
          `Open in Power BI: ${str(report.raw.webUrl) || portalLink(workspace, { kind: 'reports', id: report.id })}`,
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_get_report_layout',
    {
      title: 'Power BI · Read a report’s visuals and filters',
      description:
        'What is on a report: each page’s visuals with the fields they show, and the filters ' +
        'at every level — the whole report, each page, each visual, and what slicers have ' +
        'selected — as the report was saved. `page` keeps one page. Field names are the ' +
        'semantic model’s (Table[Column]), ready for powerbi_query_semantic_model. Renkei ' +
        'reads the report’s file for this, so you need to be allowed to download the report; ' +
        'a paginated report cannot be read this way.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        workspace: workspaceField,
        report: z.string().min(1).describe('The report: its id or exact name.'),
        page: z
          .string()
          .optional()
          .describe('Only this page: its display name, or its name as powerbi_get_report gives.'),
      }),
    },
    async ({ workspace: ref, report: reportRef, page }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const report = await resolveItem(context, access, workspace, 'reports', reportRef);
      if (typeof report === 'string') return errText(report);
      if (str(report.raw.reportType) === 'PaginatedReport') {
        return errText(
          `"${report.name}" is a paginated report; it has no pages, visuals and filters to read this way.`
        );
      }
      const exported = await exportReport(context, access, workspace, report.id);
      if (!exported.ok) {
        return errText(
          `Power BI would not hand over "${report.name}"’s file, which is where its visuals ` +
            `and filters are kept: ${exported.error} powerbi_get_report still lists its pages.`
        );
      }
      const layout = await readPbixLayout(exported.bytes);
      if (typeof layout === 'string') return errText(`"${report.name}": ${layout}`);
      return textResult(
        [
          `Report "${report.name}" in "${workspace.name}", as saved` +
            (str(report.raw.datasetId) ? ` — semantic model ${str(report.raw.datasetId)}` : ''),
          layoutText(layout, page),
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_list_dashboards',
    {
      title: 'Power BI · List dashboards in a workspace',
      description: 'The dashboards in a workspace, with their ids.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace: ref }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const listed = await powerbiListing(context, access, `${scopePath(workspace)}/dashboards`);
      if (!listed.ok) return errText(`Could not list dashboards: ${listed.error}`);
      const dashboards = listed.values.map(namedOf).sort((a, b) => a.name.localeCompare(b.name));
      if (dashboards.length === 0) return textResult(`"${workspace.name}" has no dashboards.`);
      return textResult(
        [
          `${dashboards.length} dashboard(s) in "${workspace.name}":`,
          ...dashboards.map((d) => `- ${d.name} — id ${d.id}`),
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_get_dashboard',
    {
      title: 'Power BI · Get a dashboard',
      description:
        'One dashboard and its tiles, each with the report and semantic model it comes from. ' +
        'Name the workspace it is in.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        workspace: workspaceField,
        dashboard: z.string().min(1).describe('The dashboard: its id or exact name.'),
      }),
    },
    async ({ workspace: ref, dashboard: dashboardRef }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const dashboard = await resolveItem(context, access, workspace, 'dashboards', dashboardRef);
      if (typeof dashboard === 'string') return errText(dashboard);
      const tiles = await powerbiListing(
        context,
        access,
        `${scopePath(workspace)}/dashboards/${dashboard.id}/tiles`
      );
      return textResult(
        [
          `Dashboard "${dashboard.name}" in "${workspace.name}" — id ${dashboard.id}`,
          tiles.ok
            ? tiles.values.length
              ? `Tiles:\n${tileLines(tiles.values).join('\n')}`
              : 'No tiles.'
            : `Tiles could not be listed: ${tiles.error}`,
          `Open in Power BI: ${str(dashboard.raw.webUrl) || portalLink(workspace, { kind: 'dashboards', id: dashboard.id })}`,
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_list_apps',
    {
      title: 'Power BI · List installed apps',
      description:
        'The Power BI apps you have installed — how an organization hands out finished reports ' +
        '— with their ids, who published each and when it was last updated.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const listed = await powerbiListing(context, access, '/apps');
      if (!listed.ok) return errText(`Could not list your apps: ${listed.error}`);
      const apps = listed.values.map(namedOf).sort((a, b) => a.name.localeCompare(b.name));
      if (apps.length === 0) return textResult('You have no Power BI apps installed.');
      return textResult(
        [
          `${apps.length} installed app(s):`,
          ...apps.map(
            (app) =>
              `- ${app.name} — id ${app.id}` +
              (str(app.raw.publishedBy) ? `, published by ${str(app.raw.publishedBy)}` : '') +
              (str(app.raw.lastUpdate) ? `, updated ${str(app.raw.lastUpdate).slice(0, 10)}` : '') +
              (str(app.raw.description) ? ` — ${str(app.raw.description)}` : '')
          ),
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_get_app',
    {
      title: 'Power BI · Get an installed app',
      description:
        'One installed app: its reports and its dashboards with their tiles. An app holds ' +
        'copies published from a workspace; a report’s visuals, filters and data are read ' +
        'from that workspace (powerbi_get_report_layout, powerbi_query_semantic_model), which ' +
        'you need to belong to.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        app: z.string().min(1).describe('The app: its id or exact name.'),
      }),
    },
    async ({ app: appRef }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const app = await resolveApp(context, access, appRef);
      if (typeof app === 'string') return errText(app);
      const [reports, dashboards] = await Promise.all([
        powerbiListing(context, access, `/apps/${app.id}/reports`),
        powerbiListing(context, access, `/apps/${app.id}/dashboards`),
      ]);
      const lines = [
        `App "${app.name}" — id ${app.id}`,
        str(app.raw.description) ? `Description: ${str(app.raw.description)}` : '',
        str(app.raw.workspaceId) ? `Published from workspace ${str(app.raw.workspaceId)}` : '',
      ];
      if (!reports.ok) lines.push(`Reports could not be listed: ${reports.error}`);
      else if (reports.values.length === 0) lines.push('No reports.');
      else {
        lines.push('Reports:');
        for (const report of reports.values.map(namedOf)) {
          const original = str(report.raw.originalReportObjectId);
          lines.push(reportLine(report) + (original ? `, published from report ${original}` : ''));
        }
      }
      if (!dashboards.ok) lines.push(`Dashboards could not be listed: ${dashboards.error}`);
      else if (dashboards.values.length === 0) lines.push('No dashboards.');
      else {
        for (const dashboard of dashboards.values.map(namedOf)) {
          lines.push(`Dashboard "${dashboard.name}" — id ${dashboard.id}`);
          const tiles = await powerbiListing(
            context,
            access,
            `/apps/${app.id}/dashboards/${dashboard.id}/tiles`
          );
          lines.push(
            ...(tiles.ok
              ? tileLines(tiles.values).map((line) => `  ${line}`)
              : [`  Tiles could not be listed: ${tiles.error}`])
          );
        }
      }
      return textResult(lines.filter(Boolean).join('\n'));
    }
  );
}
