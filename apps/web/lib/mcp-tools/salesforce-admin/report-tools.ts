/**
 * Report types and reports, built the way objects are: a proposal stores
 * the exact deployment — a custom report type (@renkei/connector-salesforce
 * report-metadata.ts buildReportTypePackage), or a report in a folder,
 * existing or new (buildReportPackage) — Salesforce validates it with a
 * check-only deploy, and the person applies it from the review page.
 *
 * The reads give what a proposal needs to name things right: the org's
 * report types and one type's columns (the Reports and Dashboards REST
 * API's `/analytics/reportTypes`), and its report folders. A report on a
 * new custom object needs its report type applied first.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  isCustomReportType,
  reportableFields,
  reportFileColumn,
  reportFileColumnsFromLayout,
  reportLines,
  reportTypeTables,
  type DescribeSObject,
  type ReportObjectInfo,
} from '@renkei/connector-salesforce';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import {
  errText,
  rec,
  recs,
  sfGet,
  str,
  textResult,
  type SalesforceAccess,
} from '../salesforce/client';
import { describeObject } from '../salesforce/schema';
import { findReports, isMissingReportType, listReportFolders } from '@/lib/salesforce-admin/plan';
import { readReport, readReportType } from '@/lib/salesforce-admin/whole-components';

/** A report type's columns by section, from its describe: API name → label and type. */
interface ReportTypeDescribe {
  type: string;
  label: string;
  sections: Array<{
    label: string;
    columns: Array<{ name: string; label: string; dataType: string }>;
  }>;
  scopes: Array<{ value: string; label: string }>;
  defaultScope: string;
}

async function describeReportType(
  context: MCPToolContext,
  access: SalesforceAccess,
  type: string
): Promise<ReportTypeDescribe | string> {
  const answer = await sfGet(context, access, `/analytics/reportTypes/${encodeURIComponent(type)}`);
  if (!answer.ok) {
    return isMissingReportType(answer)
      ? `There is no report type ${type} (salesforce_admin_list_report_types lists them).`
      : answer.error;
  }
  const body = rec(answer.body);
  const metadata = rec(body.reportMetadata);
  const typeInfo = rec(metadata.reportType);
  const typeMetadata = rec(body.reportTypeMetadata);
  const scopeInfo = rec(typeMetadata.scopeInfo);
  return {
    type: str(typeInfo.type) || type,
    label: str(typeInfo.label) || type,
    sections: recs(typeMetadata.categories).map((category) => ({
      label: str(category.label),
      columns: Object.entries(rec(category.columns)).map(([name, column]) => ({
        name,
        label: str(rec(column).label),
        dataType: str(rec(column).dataType),
      })),
    })),
    scopes: recs(scopeInfo.values).map((v) => ({ value: str(v.value), label: str(v.label) })),
    defaultScope: str(scopeInfo.defaultValue),
  };
}

/**
 * A custom report type's columns as a report file names them, keyed by the
 * describe's name. Read from the type's own layout when it can be
 * (reportFileColumnsFromLayout, through the delegate's readMetadata): that
 * is exact, a lookup offered as itself included. A column the layout does
 * not explain, or a type whose layout cannot be read, falls back to the
 * names themselves (reportFileColumn), describing the objects along each
 * one to tell a child relationship (part of the table) from a lookup.
 */
async function reportFileColumns(
  context: MCPToolContext,
  access: SalesforceAccess,
  described: ReportTypeDescribe
): Promise<Map<string, string>> {
  const describeNames = described.sections.flatMap((section) =>
    section.columns.map((column) => column.name)
  );
  const live = await readReportType(context, access, described.type);
  let fromLayout = new Map<string, string>();
  if (live && typeof live !== 'string') {
    const layout = recs(live.metadata.sections).flatMap((section) =>
      recs(section.columns).map((column) => ({
        table: str(column.table),
        field: str(column.field),
      }))
    );
    // Each table's object, down the join path, to find what a layout
    // lookup points at and that object's name field.
    const objects = new Map<string, DescribeSObject>();
    let parent: DescribeSObject | null = null;
    for (const table of reportTypeTables(live.metadata)) {
      const segment = (table.split('.').pop() ?? '').toLowerCase();
      const object: string | undefined = parent
        ? (parent.childRelationships ?? []).find(
            (rel) => rel.relationshipName?.toLowerCase() === segment
          )?.childSObject
        : table;
      const describe: DescribeSObject | string | null = object
        ? await describeObject(context, access, object)
        : null;
      if (!describe || typeof describe === 'string') break;
      objects.set(table.toLowerCase(), describe);
      parent = describe;
    }
    const nameFields = new Map<string, string>();
    for (const { table, field } of layout) {
      if (field.includes('.')) continue;
      const lookup = objects
        .get(table.toLowerCase())
        ?.fields.find(
          (f) =>
            f.name.toLowerCase() === field.toLowerCase() ||
            f.relationshipName?.toLowerCase() === field.toLowerCase()
        );
      const target = lookup?.referenceTo?.[0];
      if (!target) continue;
      const related = await describeObject(context, access, target);
      const nameField =
        typeof related === 'string' ? undefined : related.fields.find((f) => f.nameField)?.name;
      if (nameField) nameFields.set(`${table}.${field}`.toLowerCase(), nameField);
    }
    fromLayout = reportFileColumnsFromLayout(
      describeNames,
      layout,
      (table, field) => nameFields.get(`${table}.${field}`.toLowerCase()),
      // A joined table's columns may be described by its object's name.
      (table) => objects.get(table.toLowerCase())?.name
    );
  }
  if (fromLayout.size === describeNames.length) return fromLayout;
  const children = new Map<string, Record<string, string> | undefined>();
  const load = async (object: string) => {
    if (children.has(object)) return children.get(object);
    const info = objectInfo(await describeObject(context, access, object));
    children.set(object, info?.children);
    return info?.children;
  };
  const names = new Map<string, string>(fromLayout);
  for (const column of described.sections.flatMap((section) => section.columns)) {
    if (names.has(column.name)) continue;
    const parts = column.name.split('.');
    let object = parts[0];
    for (let at = 1; at < parts.length - 1; at += 1) {
      const next = await load(object);
      const relationship = Object.keys(next ?? {}).find(
        (name) => name.toLowerCase() === parts[at].toLowerCase()
      );
      if (!relationship || !next) break;
      object = next[relationship];
    }
    if (parts.length > 2) await load(object);
    names.set(
      column.name,
      reportFileColumn(column.name, (name) => children.get(name))
    );
  }
  return names;
}

/**
 * The one report a name and an optional folder name, read whole — or why
 * there is not exactly one.
 */
async function liveReport(
  context: MCPToolContext,
  access: SalesforceAccess,
  report: string,
  folder: string | undefined
) {
  const found = await findReports(context, access, report.trim(), folder?.trim() || undefined);
  if (typeof found === 'string') return found;
  if (found.length === 0) {
    return `There is no report "${report}"${folder ? ` in the folder "${folder}"` : ' in a report folder'} (a report in a private folder or in Unfiled Public Reports cannot be read here; move it to a folder first).`;
  }
  if (found.length > 1) {
    return `Several reports are called "${report}": ${found.map((r) => `${r.folder.name} / ${r.name} (${r.folder.developerName}/${r.developerName})`).join('; ')}. Name one by its API name and folder.`;
  }
  const ref = found[0];
  const live = await readReport(
    context,
    access,
    `${ref.folder.developerName}/${ref.developerName}`
  );
  if (typeof live === 'string') return live;
  if (!live) return `Salesforce did not return the report ${ref.folder.name} / ${ref.name}.`;
  return { ref, live };
}

/** The describe as a report type proposal needs it. */
function objectInfo(describe: Awaited<ReturnType<typeof describeObject>>): ReportObjectInfo | null {
  if (typeof describe === 'string') return null;
  const { fields, nameField } = reportableFields(describe.fields);
  return {
    name: describe.name,
    labelPlural: describe.labelPlural || describe.label,
    fields,
    ...(nameField ? { nameField } : {}),
    lookups: describe.fields.flatMap((field) =>
      field.type === 'reference' && field.relationshipName ? [field.relationshipName] : []
    ),
    children: Object.fromEntries(
      (describe.childRelationships ?? []).flatMap((rel) =>
        rel.relationshipName ? [[rel.relationshipName, rel.childSObject]] : []
      )
    ),
  };
}

export function registerAdminReportTools(
  server: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  server.registerTool(
    'salesforce_admin_list_report_types',
    {
      title: 'Salesforce Admin · Read — Report types',
      description:
        'The org’s report types, standard and custom, by category; or, given `type`, one report ' +
        'type’s columns by section with their API names and data types, and the record scopes ' +
        'it offers — the names a report’s columns, groupings and filters use. A custom report ' +
        'type’s API name ends in __c.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        type: z.string().optional().describe('A report type’s API name, to list its columns.'),
        search: z.string().optional().describe('Only types whose label or name contains this.'),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      if (args.type) {
        const described = await describeReportType(context, access, args.type.trim());
        if (typeof described === 'string') return errText(described);
        const custom = isCustomReportType(described.type);
        let shown = 0;
        const lines = [`${described.label} (${described.type})`];
        if (described.scopes.length > 0) {
          lines.push(
            `Records (scope): ${described.scopes.map((s) => `${s.value} — ${s.label}`).join('; ')}${described.defaultScope ? ` (default ${described.defaultScope})` : ''}`
          );
        }
        // A custom type's columns, named the way a report on it names them.
        const fileNames = custom ? await reportFileColumns(context, access, described) : null;
        if (custom) {
          lines.push(
            'Columns are listed as a report on this type names them (the table, a $, then the field or lookup path): use them as they are in salesforce_admin_propose_report.',
            'A field it lacks is added to this report type itself, with salesforce_admin_propose_report_type_changes; a second report type is not needed.'
          );
        }
        for (const section of described.sections) {
          lines.push('', `${section.label}:`);
          for (const column of section.columns) {
            if (shown >= 500) break;
            lines.push(
              `  ${fileNames?.get(column.name) ?? column.name} — ${column.label} (${column.dataType})`
            );
            shown += 1;
          }
        }
        const total = described.sections.reduce((n, s) => n + s.columns.length, 0);
        if (total > shown) lines.push('', `${total - shown} more columns not shown.`);
        return textResult(lines.join('\n'));
      }
      const answer = await sfGet(context, access, '/analytics/reportTypes');
      if (!answer.ok) return errText(answer.error);
      const wanted = args.search?.trim().toLowerCase() ?? '';
      const lines: string[] = [];
      let count = 0;
      for (const category of Array.isArray(answer.body) ? answer.body.map(rec) : []) {
        const types = recs(category.reportTypes).filter(
          (t) =>
            !wanted ||
            str(t.label).toLowerCase().includes(wanted) ||
            str(t.type).toLowerCase().includes(wanted)
        );
        if (types.length === 0) continue;
        lines.push(`${str(category.label)}:`);
        for (const t of types) {
          if (count >= 200) break;
          lines.push(`  ${str(t.label)} — ${str(t.type)}`);
          count += 1;
        }
      }
      if (lines.length === 0)
        return textResult(wanted ? `No report type matches "${args.search}".` : 'No report types.');
      if (count >= 200) lines.push('', 'More not shown: narrow with search.');
      return textResult(lines.join('\n'));
    }
  );

  server.registerTool(
    'salesforce_admin_list_report_folders',
    {
      title: 'Salesforce Admin · Read — Report folders',
      description:
        'The org’s report folders the person can see: name, API name, and who sees them ' +
        '(Public, Hidden, or Shared with named people and groups). A proposed report goes in one ' +
        'of these, or in a new folder it creates.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const folders = await listReportFolders(context, access);
      if (typeof folders === 'string') return errText(folders);
      if (folders.length === 0) return textResult('No report folders yet.');
      return textResult(
        folders
          .map((f) => `${f.name} — ${f.developerName} (${f.accessType || 'unknown'})`)
          .join('\n')
      );
    }
  );

  server.registerTool(
    'salesforce_admin_get_report',
    {
      title: 'Salesforce Admin · Read — A report as it is built',
      description:
        'One existing report’s definition: its report type, format, columns with their ' +
        'summaries, groupings, filters as its filter logic numbers them, date range, records ' +
        '(scope) and sort — what salesforce_admin_propose_report_changes changes. By the ' +
        'report’s name or API name, with its folder when several share the name.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        report: z.string().min(1).describe('The report’s name or API name.'),
        folder: z.string().optional().describe('Its folder, by name or API name.'),
      }),
    },
    async (args) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const found = await liveReport(context, access, args.report, args.folder);
      if (typeof found === 'string') return errText(found);
      return textResult(
        [
          `${found.ref.folder.name} / ${found.ref.name} (${found.live.fullName})`,
          ...reportLines(found.live.metadata),
        ].join('\n')
      );
    }
  );
}
