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
 * Tools whose RESULT is a chart: the tool fetched the rows itself (a Power
 * BI query, as the person) and answers with the request in its result's
 * `structuredContent.chart`, so the model never holds or copies the data.
 * Named here, not discovered: only the app's own tools draw this way.
 */
export const CHART_RESULT_TOOLS: readonly string[] = ['powerbi_show_visual'];

export function isChartResultTool(name: string): boolean {
  return CHART_RESULT_TOOLS.includes(name);
}

/** The mockup a chart-result tool's stored result draws, or null when it holds none. */
export function mockupOfResult(name: string, structuredContent: unknown): MockupParse | null {
  if (!isChartResultTool(name) || !isRecord(structuredContent)) return null;
  if (structuredContent.chart === undefined) return null;
  return parseChartRequest(structuredContent.chart);
}

/** Whether a tool's calls are drawn as a card in the thread. */
export function drawsMockup(name: string): boolean {
  return name === MOCKUP_TOOL || name === CHART_TOOL;
}

/**
 * The mockup a stored tool call draws, whichever tool made it — or null
 * when the call is not one that draws.
 */
export function mockupOfCall(name: string, input: unknown): MockupParse | null {
  if (name === MOCKUP_TOOL) return parseMockupRequest(input);
  if (name === CHART_TOOL) return parseChartRequest(input);
  return null;
}
