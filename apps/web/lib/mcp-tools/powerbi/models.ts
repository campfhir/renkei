/**
 * The powerbi_ reads of semantic models: which a workspace holds, what one
 * is made of (tables, columns, measures, relationships), a DAX query
 * against it, and a query shown to the person as a live chart
 * (powerbi_show_visual: the rows ride in the result's structuredContent and
 * the thread draws them, lib/mockups/chart.ts). Queries run as the person, so Power BI's row-level security
 * and their Build permission decide what comes back.
 *
 * These are the tools that return a model's DATA, to whatever AI model the
 * person is talking to; they stand on a scope an org admin has to tick
 * (lib/powerbi-scopes.ts).
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  daxColumnLabels,
  daxTableText,
  runDax,
  type DaxOutcome,
  type DaxTable,
} from '@renkei/connector-powerbi';
import { CHART_KINDS, CHART_MAX_ROWS, parseChartSpec } from '@renkei/ui/pure';
import type { MCPToolContext } from '../common';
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
  resolveItem,
  resolveWorkspace,
  scopePath,
  type Named,
  type Workspace,
} from './resolve';
import { workspaceField } from './content';

const modelField = z
  .string()
  .min(1)
  .describe(
    'The semantic model: its id (a report names it as its semantic model) or its exact name.'
  );

/** Rows a query returns unless asked otherwise, and the most it may be asked for. */
const DEFAULT_ROWS = 100;
const MAX_ROWS = 1000;
/** The most text one answer carries; rows past it are cut and said to be. */
const MAX_ANSWER_CHARS = 60_000;

/** The rows of a shown visual the model is given back, to say what it shows. */
const VISUAL_ROWS_TOLD = 20;

/** When a visual's data was read, as its note says it: "30 Nov 2026, 14:05 UTC". */
function readAt(now: Date): string {
  const day = now.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const time = now.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return `${day}, ${time} UTC`;
}

const QUERY_HELP =
  'Querying needs the Power BI tenant setting "Dataset Execute Queries REST API" switched on, ' +
  'and Build permission on the semantic model.';

async function query(
  context: PowerBiCallContext,
  access: PowerBiAccess,
  workspace: Workspace,
  model: Named,
  dax: string,
  maxRows: number
): Promise<DaxOutcome> {
  const outcome = await runDax(
    access.fetcher,
    access.base,
    `${scopePath(workspace)}/datasets/${encodeURIComponent(model.id)}`,
    dax,
    maxRows
  );
  // A query's own mistake is the asker's to fix, not a refusal worth a log line.
  if (!outcome.ok && outcome.code !== 'QueryError') {
    await logRefusal(context, `query of semantic model "${model.name}"`, outcome);
  }
  return outcome;
}

/** A table's rows as records keyed by bare, lower-case column name: `[Name]` → `name`. */
function records(table: DaxTable | undefined): Record<string, string>[] {
  if (!table) return [];
  const keys = table.columns.map((column) =>
    column.replace(/^.*\[/, '').replace(/\]$/, '').toLowerCase()
  );
  return table.rows.map((row) =>
    Object.fromEntries(
      keys.map((key, index) => [key, row[index] === null ? '' : String(row[index])])
    )
  );
}

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const hidden = (row: Record<string, string>) => (row.ishidden === 'true' ? ' (hidden)' : '');

/**
 * What a model is made of, from the INFO.VIEW functions: its tables, each
 * with its columns and measures, then its relationships.
 */
function schemaText(tables: DaxTable[]): string {
  const [tableRows, columnRows, measureRows, relationshipRows] = tables.map(records);
  const lines: string[] = [];
  for (const table of tableRows ?? []) {
    lines.push(
      `Table '${table.name}'${hidden(table)}` +
        (table.description ? ` — ${oneLine(table.description, 200)}` : '')
    );
    for (const column of (columnRows ?? []).filter((c) => c.table === table.name)) {
      lines.push(
        `  - ${column.name}${column.datatype ? ` (${column.datatype})` : ''}${hidden(column)}` +
          (column.expression ? ` = ${oneLine(column.expression, 200)}` : '') +
          (column.description ? ` — ${oneLine(column.description, 200)}` : '')
      );
    }
    for (const measure of (measureRows ?? []).filter((m) => m.table === table.name)) {
      lines.push(
        `  - measure [${measure.name}]${hidden(measure)} = ${oneLine(measure.expression ?? '', 300)}` +
          (measure.description ? ` — ${oneLine(measure.description, 200)}` : '')
      );
    }
  }
  if (relationshipRows?.length) {
    lines.push('Relationships:');
    for (const r of relationshipRows) {
      lines.push(
        r.relationship
          ? `  - ${r.relationship}${r.isactive === 'false' ? ' (inactive)' : ''}`
          : `  - '${r.fromtable}'[${r.fromcolumn}] → '${r.totable}'[${r.tocolumn}]` +
              `${r.isactive === 'false' ? ' (inactive)' : ''}`
      );
    }
  }
  return lines.join('\n');
}

/** The lesser description, when the INFO functions are not to be had: tables and columns. */
function statisticsText(table: DaxTable | undefined): string {
  const byTable = new Map<string, string[]>();
  for (const row of records(table)) {
    const name = row['table name'];
    // Power BI's own row-number columns are not something to query.
    if (!name || row['column name'].startsWith('RowNumber-')) continue;
    byTable.set(name, [
      ...(byTable.get(name) ?? []),
      `  - ${row['column name']} (${row.cardinality} distinct values)`,
    ]);
  }
  return [...byTable.entries()]
    .map(([name, columns]) => [`Table '${name}'`, ...columns].join('\n'))
    .join('\n');
}

function capped(text: string): string {
  return text.length > MAX_ANSWER_CHARS
    ? `${text.slice(0, MAX_ANSWER_CHARS)}\n… (cut: the description is longer than Renkei returns at once)`
    : text;
}

export async function registerModelTools(
  server: McpServer,
  context: MCPToolContext,
  auth: PowerBiAuth
): Promise<void> {
  server.registerTool(
    'powerbi_list_semantic_models',
    {
      title: 'Power BI · List semantic models in a workspace',
      description:
        'The semantic models (datasets) in a workspace, with their ids and who configured ' +
        'each. Reports and tiles name the model they sit on by id.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ workspace: workspaceField }),
    },
    async ({ workspace: ref }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const listed = await powerbiListing(context, access, `${scopePath(workspace)}/datasets`);
      if (!listed.ok) return errText(`Could not list semantic models: ${listed.error}`);
      const models = listed.values.map(namedOf).sort((a, b) => a.name.localeCompare(b.name));
      if (models.length === 0) return textResult(`"${workspace.name}" has no semantic models.`);
      return textResult(
        [
          `${models.length} semantic model(s) in "${workspace.name}":`,
          ...models.map(
            (model) =>
              `- ${model.name} — id ${model.id}` +
              (str(model.raw.configuredBy) ? `, configured by ${str(model.raw.configuredBy)}` : '')
          ),
        ].join('\n')
      );
    }
  );

  server.registerTool(
    'powerbi_describe_semantic_model',
    {
      title: 'Power BI · Describe a semantic model',
      description:
        'What a semantic model is made of: its tables with their columns and measures (and ' +
        'each measure’s DAX), its relationships, its parameters and its last refresh. Read ' +
        'this before writing a query for powerbi_query_semantic_model.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ workspace: workspaceField, model: modelField }),
    },
    async ({ workspace: ref, model: modelRef }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const model = await resolveItem(context, access, workspace, 'datasets', modelRef);
      if (typeof model === 'string') return errText(model);

      const path = `${scopePath(workspace)}/datasets/${model.id}`;
      // Neither is served for every model (refresh history wants write
      // permission, parameters a model Power BI can read them from).
      const [refreshes, parameters] = await Promise.all([
        powerbiListing(context, access, `${path}/refreshes?$top=1`),
        powerbiListing(context, access, `${path}/parameters`),
      ]);
      const lines = [
        `Semantic model "${model.name}" in "${workspace.name}" — id ${model.id}`,
        str(model.raw.description) ? `Description: ${str(model.raw.description)}` : '',
        str(model.raw.configuredBy) ? `Configured by ${str(model.raw.configuredBy)}` : '',
      ];
      const last = refreshes.ok ? refreshes.values[0] : undefined;
      if (last) {
        lines.push(
          `Last refresh: ${str(last.status) || 'unknown'}` +
            (str(last.endTime) || str(last.startTime)
              ? `, ${str(last.endTime) || str(last.startTime)}`
              : '')
        );
      }
      if (parameters.ok && parameters.values.length) {
        lines.push(
          'Parameters:',
          ...parameters.values.map(
            (p) => `  - ${str(p.name)} (${str(p.type)}) = ${str(p.currentValue)}`
          )
        );
      }

      // One table per EVALUATE, in this order; only the Arrow call takes INFO functions.
      const schema = await query(
        context,
        access,
        workspace,
        model,
        'EVALUATE INFO.VIEW.TABLES() EVALUATE INFO.VIEW.COLUMNS() ' +
          'EVALUATE INFO.VIEW.MEASURES() EVALUATE INFO.VIEW.RELATIONSHIPS()',
        20_000
      );
      if (schema.ok && schema.tables.length >= 3) {
        lines.push(schemaText(schema.tables));
      } else {
        const statistics = await query(
          context,
          access,
          workspace,
          model,
          'EVALUATE COLUMNSTATISTICS()',
          20_000
        );
        if (!statistics.ok) {
          lines.push(
            `Its tables and measures could not be read: ${statistics.error} ${QUERY_HELP}`
          );
        } else {
          lines.push(
            statisticsText(statistics.tables[0]),
            'Its measures and relationships could not be listed: this model does not take the ' +
              'query that names them. Its reports’ visuals name the measures they use ' +
              '(powerbi_get_report_layout).'
          );
        }
      }
      lines.push(`Open in Power BI: ${portalLink(workspace, { kind: 'datasets', id: model.id })}`);
      return textResult(capped(lines.filter(Boolean).join('\n')));
    }
  );

  server.registerTool(
    'powerbi_query_semantic_model',
    {
      title: 'Power BI · Query a semantic model',
      description:
        'Run one DAX query against a semantic model as you, and return its rows — what a ' +
        'report’s visual shows is its fields, grouped and filtered, from the model. The query ' +
        'starts with EVALUATE (or DEFINE … EVALUATE), e.g. `EVALUATE SUMMARIZECOLUMNS(' +
        '\'Sales\'[Region], "Total", [Total Sales])`; wrap it in TOPN or filter it to keep the ' +
        'answer small. Your row-level security applies. Read-only: DAX queries cannot change ' +
        'a model. Use powerbi_describe_semantic_model for table, column and measure names, and ' +
        'powerbi_get_report_layout for the fields and filters of a report’s visuals.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        workspace: workspaceField,
        model: modelField,
        query: z.string().min(1).describe('The DAX query.'),
        max_rows: z
          .number()
          .int()
          .min(1)
          .max(MAX_ROWS)
          .optional()
          .describe(`Rows to return per table: ${DEFAULT_ROWS} unless given, ${MAX_ROWS} at most.`),
      }),
    },
    async ({ workspace: ref, model: modelRef, query: dax, max_rows: maxRows }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const model = await resolveItem(context, access, workspace, 'datasets', modelRef);
      if (typeof model === 'string') return errText(model);

      const outcome = await query(context, access, workspace, model, dax, maxRows ?? DEFAULT_ROWS);
      if (!outcome.ok) {
        return errText(
          outcome.code === 'QueryError'
            ? `Power BI could not run the query: ${outcome.error}`
            : `The query of "${model.name}" was refused: ${outcome.error} ${QUERY_HELP}`
        );
      }
      const parts: string[] = [];
      let cut = outcome.truncated;
      let room = MAX_ANSWER_CHARS;
      for (const table of outcome.tables) {
        // Whole rows only: drop from the end until the table fits what is left.
        let rows = table.rows;
        let text = daxTableText({ columns: table.columns, rows });
        while (text.length > room && rows.length > 0) {
          rows = rows.slice(0, Math.floor(rows.length / 2));
          text = daxTableText({ columns: table.columns, rows });
          cut = true;
        }
        room -= text.length;
        parts.push(`${rows.length} row(s):\n${text}`);
      }
      if (parts.length === 0) parts.push('The query returned no table.');
      if (cut) {
        parts.push(
          'More rows exist than are shown. Narrow the query (filter it, or TOPN) or raise max_rows.'
        );
      }
      return textResult([`From "${model.name}" in "${workspace.name}":`, ...parts].join('\n\n'));
    }
  );

  server.registerTool(
    'powerbi_show_visual',
    {
      title: 'Power BI · Show a query as a chart',
      description:
        'Run one DAX query against a semantic model as you and show its rows to the person as ' +
        'a live chart or table in the chat: they can hover a value, hide a series, switch to ' +
        'a sortable table, and press a value to ask about it. The rows go straight from Power ' +
        'BI into the view — you do not copy them — and the view says where they came from and ' +
        'when; it is a snapshot, not a live report. Use it to show what a report’s visual ' +
        'shows (its fields from powerbi_get_report_layout, grouped and filtered the same way), ' +
        'or any figure worth seeing drawn. Write the query to return the few rows the view ' +
        'needs: one row per category, a column per series (SUMMARIZECOLUMNS, TOPN). Columns ' +
        'are named as a person reads them: `Sales[Region]` is "Region", a measure `[Total]` ' +
        'is "Total" — use those names for x and series. Kinds: "bar" to compare categories; ' +
        '"stacked-bar" when each category’s parts add up; "horizontal-bar" for long names or ' +
        'ranking; "line" for a trend (order the rows by date), "area" for one series’ trend; ' +
        '"share" (a bar) or "donut" for one whole in a handful of parts; "stats" for headline ' +
        'numbers; "table" ' +
        'for detail. One value axis: measures of different scale are separate views. To read ' +
        'rows yourself without showing them, use powerbi_query_semantic_model.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        workspace: workspaceField,
        model: modelField,
        query: z.string().min(1).describe('The DAX query whose first table is shown.'),
        kind: z.enum(CHART_KINDS).describe('The form of the view.'),
        title: z.string().min(1).describe('What the view shows, as a heading.'),
        subtitle: z
          .string()
          .optional()
          .describe('A line under the title: the unit, the period, the filters applied.'),
        x: z
          .string()
          .optional()
          .describe('The column that names the categories. Default: the first column.'),
        series: z
          .array(z.string())
          .optional()
          .describe('The value columns to draw. Default: every column of numbers other than x.'),
      }),
    },
    async ({ workspace: ref, model: modelRef, query: dax, kind, title, subtitle, x, series }) => {
      const access = await auth.resolve();
      if (typeof access === 'string') return errText(access);
      const workspace = await resolveWorkspace(context, access, ref);
      if (typeof workspace === 'string') return errText(workspace);
      const model = await resolveItem(context, access, workspace, 'datasets', modelRef);
      if (typeof model === 'string') return errText(model);

      const outcome = await query(context, access, workspace, model, dax, CHART_MAX_ROWS);
      if (!outcome.ok) {
        return errText(
          outcome.code === 'QueryError'
            ? `Power BI could not run the query: ${outcome.error}`
            : `The query of "${model.name}" was refused: ${outcome.error} ${QUERY_HELP}`
        );
      }
      const table = outcome.tables[0];
      if (!table || table.rows.length === 0) {
        return errText('The query returned no rows, so there is nothing to show.');
      }
      if (outcome.truncated) {
        return errText(
          `The query returns more than ${CHART_MAX_ROWS} rows, more than one view holds. ` +
            'Group or filter it (SUMMARIZECOLUMNS, TOPN) so it returns what the view needs.'
        );
      }
      const columns = daxColumnLabels(table.columns);
      const chart = {
        kind,
        title,
        subtitle,
        columns,
        rows: table.rows,
        x,
        series,
        note: `Power BI · ${model.name} in ${workspace.name} · read ${readAt(new Date())}`,
      };
      // The same check the page that draws it makes, so what is shown can be drawn.
      const parsed = parseChartSpec(chart);
      if (!parsed.ok) {
        return errText(`${parsed.message} The query’s columns are: ${columns.join(', ')}.`);
      }
      const told = table.rows.slice(0, VISUAL_ROWS_TOLD);
      return {
        content: [
          {
            type: 'text' as const,
            text: [
              `Showed “${parsed.spec.title}” to the person as a live ${kind === 'table' ? 'table' : `${kind} chart`} in the chat: ` +
                `${table.rows.length} row(s) from "${model.name}" in "${workspace.name}". ` +
                'Say in a sentence or two what it shows — the point of it, not a list of its numbers.',
              table.rows.length > told.length ? `Its first ${told.length} rows:` : 'Its rows:',
              daxTableText({ columns, rows: told }),
            ].join('\n\n'),
          },
        ],
        structuredContent: { chart: parsed.spec },
      };
    }
  );
}
