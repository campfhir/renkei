/**
 * A chart in a chat: the model describes it (what kind, which columns,
 * the rows) and the thread draws it, live, in the same sealed frame a
 * mockup is drawn in. Pure — the tool that takes the request
 * (lib/chat/mockup-tools.ts), the route that serves the document and the
 * thread that finds the call again all read it through here.
 *
 * A chart is a mockup whose code the app wrote: one line that hands the
 * request to `ChartView` (packages/ui). The rows go in as data, exactly
 * as they were given, so nothing is retyped and nothing the rows say is
 * ever run.
 */

import { isRecord } from '@renkei/guards';
import { tableText } from '@/lib/chart-data/table';
import { parseChartSpec, type ChartSpec } from '@renkei/ui/pure';
import {
  MOCKUP_TOOL,
  MOCKUP_UI_MODULE,
  parseMockupRequest,
  type MockupParse,
  type MockupRequest,
} from './request';

export const CHART_TOOL = 'chat_show_chart';

/** The width a chart is laid out at until its card says how wide it is. */
export const CHART_WIDTH = 720;

/** The most a chart's data may weigh, as JSON. */
export const CHART_DATA_MAX_CHARS = 400_000;

/** JSON that is also safe as a JavaScript expression in a module's source. */
function asSource(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The mockup that draws a chart request. */
export function chartMockupRequest(spec: ChartSpec): MockupRequest {
  return {
    title: spec.title,
    format: 'react',
    source: [
      `import { ChartView } from '${MOCKUP_UI_MODULE}';`,
      `const spec = ${asSource(spec)};`,
      'export default function Chart() {',
      // The thread's card frames and names it already.
      '  return <div className="p-4"><ChartView spec={spec} frameless /></div>;',
      '}',
    ].join('\n'),
    css: '',
    width: CHART_WIDTH,
    height: null,
    interactive: true,
  };
}

export function parseChartRequest(input: unknown): MockupParse {
  const parsed = parseChartSpec(input);
  if (!parsed.ok) return parsed;
  const request = chartMockupRequest(parsed.spec);
  if (request.source.length > CHART_DATA_MAX_CHARS) {
    return {
      ok: false,
      message:
        'The data is too large to show in one view. Summarise it first: group it, keep the top rows, or drop columns nobody will read.',
    };
  }
  return { ok: true, request };
}

/**
 * Tools whose RESULT is a chart: the tool fetched the rows itself — a
 * query run as the person, a file read on the server, a service's own
 * figures — and answers with the request in its result's
 * `structuredContent.chart` (`chartToolResult`), so the model never holds
 * or copies the data. Named here, not discovered: only the app's own
 * tools draw this way, never a server someone else runs.
 */
export const CHART_RESULT_TOOLS: readonly string[] = [
  // With a `source` (a file, a pasted table) rather than rows of its own.
  CHART_TOOL,
  'powerbi_show_visual',
  'mirth_show_statistics',
];

export function isChartResultTool(name: string): boolean {
  return CHART_RESULT_TOOLS.includes(name);
}

/** Whether a tool's calls may be drawn as a card in the thread. */
export function drawsMockup(name: string): boolean {
  return name === MOCKUP_TOOL || isChartResultTool(name);
}

/**
 * The mockup a stored tool call draws — from the chart its result holds,
 * for a tool that fetched the rows, else from its own input — or null
 * when the call is not one that draws.
 */
export function mockupOfStep(
  name: string,
  input: unknown,
  structuredContent: unknown
): MockupParse | null {
  if (name === MOCKUP_TOOL) return parseMockupRequest(input);
  if (!isChartResultTool(name)) return null;
  if (isRecord(structuredContent) && structuredContent.chart !== undefined) {
    return parseChartRequest(structuredContent.chart);
  }
  // Only the chat's own chart tool can carry its rows in the call itself.
  return name === CHART_TOOL ? parseChartRequest(input) : null;
}

/** The rows of a shown chart a tool gives the model back, to say what it shows. */
export const CHART_ROWS_TOLD = 20;

export type ChartToolResult =
  | { ok: true; text: string; structuredContent: { chart: ChartSpec } }
  | { ok: false; message: string };

/**
 * What a tool that fetched a chart's rows answers with: the request for
 * the thread to draw (`structuredContent.chart`), and for the model a line
 * on what the person now sees and the first rows, so it can speak about
 * them without having carried them. `from` says where the rows came from
 * ("sales.csv", `"Sales model" in "Finance"`).
 */
export function chartToolResult(request: unknown, from: string): ChartToolResult {
  const parsed = parseChartSpec(request);
  if (!parsed.ok) return parsed;
  const drawn = parseChartRequest(parsed.spec);
  if (!drawn.ok) return drawn;
  const { spec } = parsed;
  const told = spec.rows.slice(0, CHART_ROWS_TOLD);
  const what = spec.kind === 'table' ? 'table' : `${spec.kind} chart`;
  return {
    ok: true,
    text: [
      `Showed “${spec.title}” to the person as a live ${what} in the chat: ` +
        `${spec.rows.length} row(s) from ${from}. They can hover it, hide series, switch ` +
        'to a table, and press a value to ask about it. Say in a sentence or two what it ' +
        'shows — the point of it, not a list of its numbers.',
      spec.rows.length > told.length ? `Its first ${told.length} rows:` : 'Its rows:',
      tableText({ columns: spec.columns, rows: told }),
    ].join('\n\n'),
    structuredContent: { chart: spec },
  };
}
