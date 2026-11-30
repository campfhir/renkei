/**
 * chat_show_mockup — the model's way to show how something would look:
 * a screen, a component, a layout, an email, a diagram drawn by hand. It
 * writes the design as code — a React component styled with Tailwind (and,
 * if it likes, built from the app's own components, packages/ui), plain
 * HTML and CSS, or an SVG — and the thread draws it inline as a card the
 * person can click to open full screen and zoom (mockup-card.tsx).
 *
 * The tool keeps nothing: the source rides in the call's own input, which
 * the chat already stores, and the route that serves the document
 * (app/api/.../mockups/[toolUseId]) reads it back from there. What the
 * tool does at call time is prove the mockup builds — a React component
 * that does not compile is refused with the compiler's message, so the
 * model fixes it in the same turn instead of the person finding a broken
 * card.
 *
 * chat_show_chart is its sibling for data: the model describes a chart or
 * a table and the app writes the one line of code that draws it
 * (lib/mockups/chart.ts) — live in the thread, where a mockup is a
 * picture that opens full screen. The rows are the model's own (a result
 * it worked out), or read by the app from a `source` — a CSV, TSV or
 * Excel file of the chat, or the table the person pasted
 * (chart-source.ts) — and shaped on the way (lib/chart-data/shape.ts), so
 * a file of raw rows is drawn without the model reading it.
 *
 * Every chat has both, a code project's included. It changes nothing, so it
 * never asks; it is withheld from sub-agents (chat-delegate.ts) only
 * because they have no thread to draw a card in.
 */

import { buildMockupDocument } from '@/lib/mockups/document';
import {
  MOCKUP_CSS_MAX_CHARS,
  MOCKUP_FORMATS,
  MOCKUP_HEIGHT_MAX,
  MOCKUP_HEIGHT_MIN,
  MOCKUP_SOURCE_MAX_CHARS,
  MOCKUP_TOOL,
  MOCKUP_WIDTH_DEFAULT,
  MOCKUP_WIDTH_MAX,
  MOCKUP_WIDTH_MIN,
  parseMockupRequest,
} from '@/lib/mockups/request';
import { CHART_KINDS, CHART_MAX_ROWS, MAX_SERIES } from '@renkei/ui/pure';
import type { McpToolResult } from '@renkei/mcp-client';
import { AGGREGATES, parseShape, shapeTable } from '@/lib/chart-data/shape';
import { SOURCE_MAX_ROWS } from '@/lib/chart-data/table';
import { CHART_TOOL, chartToolResult, parseChartRequest } from '@/lib/mockups/chart';
import { parseChartSource, readChartSource } from './chart-source';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from './local-tools';

/**
 * A chart whose rows the app reads itself: from a file of the chat or the
 * table the person pasted, shaped, then handed to the thread in the
 * result (lib/mockups/chart.ts) — the model never carries them.
 */
async function chartFromSource(
  input: Record<string, unknown>,
  context: LocalToolContext
): Promise<McpToolResult> {
  if (input.columns !== undefined || input.rows !== undefined) {
    return errorResult('Give source, or columns and rows — not both.');
  }
  const source = parseChartSource(input.source);
  if (!source.ok) return errorResult(source.message);
  const shape = parseShape(input.shape);
  if (!shape.ok) return errorResult(shape.message);

  const read = await readChartSource(context, source.source);
  if (!read.ok) return errorResult(read.message);
  const shaped = shapeTable(read.table, shape.shape);
  if (!shaped.ok) return errorResult(shaped.message);
  const { table } = shaped;
  const rowsRead = read.table.rows.length;
  if (table.rows.length > CHART_MAX_ROWS) {
    return errorResult(
      `${read.origin} has ${table.rows.length.toLocaleString('en-US')} rows` +
        `${rowsRead >= SOURCE_MAX_ROWS ? ' or more' : ''}, more than one view holds (${CHART_MAX_ROWS}). ` +
        'Shape it: group_by a column with measures, or sort and limit. Its columns are: ' +
        `${read.table.columns.join(', ')}.`
    );
  }
  const result = chartToolResult(
    {
      kind: input.kind,
      title: input.title,
      subtitle: input.subtitle,
      x: input.x,
      series: input.series,
      columns: table.columns,
      rows: table.rows,
      note:
        typeof input.note === 'string' && input.note.trim()
          ? input.note
          : `${read.origin} · ${rowsRead.toLocaleString('en-US')} row${rowsRead === 1 ? '' : 's'} read`,
    },
    read.origin
  );
  if (!result.ok) {
    return errorResult(`${result.message} The columns are: ${table.columns.join(', ')}.`);
  }
  return {
    content: [{ type: 'text', text: result.text }],
    isError: false,
    meta: {},
    structuredContent: result.structuredContent,
  };
}

export function mockupTools(): LocalTool[] {
  return [
    {
      def: {
        name: MOCKUP_TOOL,
        description:
          'Show the person how something would look: a page, a screen, a component, a form, a ' +
          'dashboard, an email, a diagram drawn by hand. You write it as code and it appears ' +
          'inline in the chat as a live preview; the person can click it to open it full screen ' +
          'and zoom in. Use it whenever a picture would say more than a description — a UI you ' +
          'are about to build, a design option, a layout change. One call shows one screen; call ' +
          'it again for another screen or a revised version (a second call replaces nothing, it ' +
          'adds a card). ' +
          'Formats: "react" — one file whose default export is a component, styled with Tailwind ' +
          'utility classes; hooks work, so tabs, toggles and menus can really work. Two imports ' +
          'are available: "react", and "@renkei/ui" — this app’s own components, which look ' +
          'like the app in light and dark: Card (title, actions), Button (variant primary | ' +
          'secondary | danger | quiet; size sm | md | lg), Badge (tone neutral | green | amber ' +
          '| red | blue; variant soft | outline), Field (label, hint, error; its child is ' +
          '(id) => the control), Input, Select, Textarea, Notice (tone error | warning | success ' +
          '| info). Prefer them to styling a button or a card by hand. It also has charts and ' +
          'a data table, for a dashboard or a small tool: BarChart (data, stacked), LineChart ' +
          '(data, area), HorizontalBarChart (data), where data is { categories: string[], ' +
          'series: { name, values: (number | null)[] }[] } and onPick hears a pressed mark; ' +
          'ShareBar and DonutChart (parts: { name, value }[]), Stat (label, value, delta, deltaTone good | bad ' +
          '| neutral, deltaLabel, trend), Sparkline (values), Legend, DataTable (columns, rows ' +
          'of cells; sorts, searches, pages). Never draw a chart by hand when one of these ' +
          `fits; for a single chart or table of data, call ${CHART_TOOL} instead. ` +
          '"html" — plain HTML (a fragment, or a whole document) ' +
          'with Tailwind classes and your own css; inline <script> works. "svg" — an <svg> ' +
          'element, for an illustration, icon, logo or hand-drawn diagram. ' +
          'The preview has no network: no remote images, fonts, CDNs or fetches. Draw with ' +
          'Tailwind, CSS gradients and shapes, inline SVG and emoji; use realistic content, not ' +
          'lorem ipsum. Links and forms do not navigate. Set interactive for something the ' +
          'person is meant to use where it sits — a calculator, a filterable list, a small ' +
          'dashboard — rather than a design to look at: its card is live in the thread, laid ' +
          'out at the thread’s own width, so make it responsive. A mockup may offer the person ' +
          'a follow-up question: renkei.ask("…") (or askChat from "@renkei/ui") puts the ' +
          'question in their message box for them to send — use it on a press, for a next ' +
          'step worth asking about. A mockup that imports "@renkei/ui" or ' +
          'uses Tailwind’s dark: classes is drawn in the person’s own theme, so give every ' +
          'colour of your own its dark: counterpart; any other is drawn on a white page. ' +
          'Design for the width you set: ' +
          `${MOCKUP_WIDTH_DEFAULT} for a desktop page (default), 768 for a tablet, 390 for a phone.`,
        inputSchema: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'A short name for the card: "Settings page", "Mobile checkout".',
            },
            format: {
              type: 'string',
              enum: [...MOCKUP_FORMATS],
              description:
                'react (a component, Tailwind), html (markup, Tailwind and css), or svg (an image).',
            },
            source: {
              type: 'string',
              description:
                `The code, at most ${MOCKUP_SOURCE_MAX_CHARS} characters. react: a module with ` +
                '`export default function Mockup() { … }`, importing only from "react" and ' +
                '"@renkei/ui". html: a ' +
                'fragment or a full document. svg: an <svg> element with a viewBox.',
            },
            css: {
              type: 'string',
              description: `Extra CSS for react or html (Tailwind directives such as @apply and @theme work), at most ${MOCKUP_CSS_MAX_CHARS} characters. Optional.`,
            },
            width: {
              type: 'integer',
              minimum: MOCKUP_WIDTH_MIN,
              maximum: MOCKUP_WIDTH_MAX,
              description: `The viewport width to lay the design out at, in pixels (default ${MOCKUP_WIDTH_DEFAULT}). Use 390 for a phone screen.`,
            },
            height: {
              type: 'integer',
              minimum: MOCKUP_HEIGHT_MIN,
              maximum: MOCKUP_HEIGHT_MAX,
              description:
                'A fixed viewport height in pixels, for a design that fills a screen (h-screen). Omit to let the page be as tall as its content.',
            },
            interactive: {
              type: 'boolean',
              description:
                'true for a small tool the person uses in the thread itself (live, at the thread’s width); omit for a design to look at, which opens full screen to be used.',
            },
          },
          required: ['title', 'format', 'source'],
        },
      },
      readOnly: true,
      async execute(input) {
        const parsed = parseMockupRequest(input);
        if (!parsed.ok) return errorResult(parsed.message);
        const built = await buildMockupDocument(parsed.request);
        if (!built.ok) return errorResult(built.message);
        const { request } = parsed;
        return textResult(
          `Showed “${request.title}” inline in the chat (${request.format}, laid out ${request.width}px wide). ` +
            (request.interactive
              ? 'It is live in the thread: the person can use it where it sits. '
              : 'The person can click it to open it full screen and zoom. ') +
            'Say in a sentence or two ' +
            'what it shows and any choice worth calling out; do not paste its code again. To ' +
            'change it, call this tool again with the revised source.'
        );
      },
    },
    {
      def: {
        name: CHART_TOOL,
        description:
          'Show data as a chart or a table, live in the chat: the person can hover a mark for ' +
          'its value, hide a series from the legend, switch to the same data as a sortable, ' +
          'searchable table, and press a mark to ask a follow-up about it. You describe the ' +
          'view; you write no code. The data comes one of two ways. Give `source` when it ' +
          'already exists somewhere the app can read, and it is read there without you ' +
          'copying a row: a file of this chat or its project (CSV, TSV, or a sheet of an ' +
          'Excel .xlsx — by attachmentId or filename), or `pasted: true` for the table in the ' +
          'message the person just sent. With a source, `shape` turns raw rows into the few a ' +
          'chart shows: group by a column and sum, average, count, or take the lowest or ' +
          'highest of others, sort, keep the top N — so chart a large file by shaping it, ' +
          'not by reading it. The answer names the columns found, so a first call with kind ' +
          '"table" and a small limit is a cheap way to see what a file holds. Otherwise pass ' +
          '`columns` and `rows` yourself — a result you computed, figures from several ' +
          'places. Use it whenever numbers would read better drawn than listed. Pick the kind by what the reader must do: "bar" to compare amounts ' +
          'across categories; "stacked-bar" when the parts of each category add up to a ' +
          'total worth reading; "horizontal-bar" for long category names or ranking the parts ' +
          'of a whole; "line" for a trend over time (rows in time order), "area" for one ' +
          'series’ trend with its volume; "share" (a bar) or "donut" (a ring with the total ' +
          'in its middle) for one whole split into a handful of parts, read at a glance — to ' +
          'compare parts that are close, use "horizontal-bar" instead; "stats" for a few ' +
          'headline numbers; ' +
          '"table" when the detail matters more than the shape, or there are many columns. ' +
          'One value axis only: two measures of different scale are two charts. At most ' +
          `${MAX_SERIES} series; fold a long tail into one "Other" column yourself. Aggregate ` +
          'before you draw — a chart of thousands of raw rows says nothing. One call shows one ' +
          'view; call again for another.',
        inputSchema: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: [...CHART_KINDS], description: 'The form of the view.' },
            title: {
              type: 'string',
              description: 'What the chart shows, as a heading: "Sales by quarter".',
            },
            subtitle: {
              type: 'string',
              description: 'A line under the title: the unit, the period, the filter. Optional.',
            },
            columns: {
              type: 'array',
              items: { type: 'string' },
              description:
                'The name of each column, in order. A value column’s name is its series’ name in the legend.',
            },
            rows: {
              type: 'array',
              items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
              description: `The data: one array of cells per row, in the columns’ order (at most ${CHART_MAX_ROWS} rows). Numbers as numbers, not text; null for a missing value. Leave out, with columns, when you give source.`,
            },
            source: {
              type: 'object',
              description:
                'Where the app reads the data from, instead of columns and rows: one file, or the person’s pasted table.',
              properties: {
                attachmentId: { type: 'string', description: 'The file’s attachment id.' },
                filename: {
                  type: 'string',
                  description: 'Else the file’s name in this chat or its project (sales.csv).',
                },
                sheet: {
                  type: 'string',
                  description: 'For an Excel file, the sheet’s name. Default: the first sheet.',
                },
                pasted: {
                  type: 'boolean',
                  description:
                    'true to read the table in the person’s latest message (comma-, tab- or bar-separated lines under a header).',
                },
              },
            },
            shape: {
              type: 'object',
              description:
                'With source: steps applied to the rows read, in this order — group, keep columns, sort, limit.',
              properties: {
                group_by: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'One column (or two) whose values make the groups.',
                },
                measures: {
                  type: 'array',
                  description:
                    'What to work out for each group; with none, the rows of each group are counted.',
                  items: {
                    type: 'object',
                    properties: {
                      column: { type: 'string', description: 'The column it is taken over.' },
                      how: { type: 'string', enum: [...AGGREGATES] },
                      as: {
                        type: 'string',
                        description: 'The name of the column it makes (default "Sum of Amount").',
                      },
                    },
                    required: ['how'],
                  },
                },
                columns: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'The columns to keep, in this order. Default: all.',
                },
                sort: {
                  type: 'object',
                  properties: {
                    column: { type: 'string' },
                    descending: { type: 'boolean' },
                  },
                  required: ['column'],
                },
                limit: { type: 'integer', minimum: 1, description: 'Keep the first N rows.' },
              },
            },
            x: {
              type: 'string',
              description:
                'The column whose cells name the categories (the dates of a line, the bars’ names). Default: the first column.',
            },
            series: {
              type: 'array',
              items: { type: 'string' },
              description:
                'The value columns to draw, one series each. Default: every column of numbers other than x.',
            },
            note: {
              type: 'string',
              description:
                'Where the data came from and when, shown small under the chart: "orders.csv, 1,204 rows". Optional.',
            },
          },
          required: ['kind', 'title'],
        },
      },
      readOnly: true,
      async execute(input, context) {
        if (input.source !== undefined && input.source !== null) {
          return chartFromSource(input, context);
        }
        const parsed = parseChartRequest(input);
        if (!parsed.ok) return errorResult(parsed.message);
        const built = await buildMockupDocument(parsed.request);
        if (!built.ok) return errorResult(built.message);
        return textResult(
          `Showed “${parsed.request.title}” live in the chat. The person can hover it, hide ` +
            'series, switch to a table, and press a value to ask about it. Say in a sentence ' +
            'or two what it shows — the point of it, not a list of its numbers.'
        );
      },
    },
  ];
}
