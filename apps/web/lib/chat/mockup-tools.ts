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
 * a table and passes the rows, and the app writes the one line of code
 * that draws them (lib/mockups/chart.ts) — live in the thread, where a
 * mockup is a picture that opens full screen.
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
import { CHART_TOOL, parseChartRequest } from '@/lib/mockups/chart';
import { errorResult, textResult, type LocalTool } from './local-tools';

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
          'view and pass the data as a table — columns, then rows of cells in that order — ' +
          'exactly as a query or a file gave it; you write no code. Use it whenever numbers ' +
          'would read better drawn than listed: a result you computed, a file’s figures, a ' +
          'query’s answer. Pick the kind by what the reader must do: "bar" to compare amounts ' +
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
              description: `The data: one array of cells per row, in the columns’ order (at most ${CHART_MAX_ROWS} rows). Numbers as numbers, not text; null for a missing value.`,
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
          required: ['kind', 'title', 'columns', 'rows'],
        },
      },
      readOnly: true,
      async execute(input) {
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
