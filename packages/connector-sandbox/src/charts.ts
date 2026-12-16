/**
 * why: `sandbox_render_chart` and `chat_write_chart` share this vocabulary
 * so a render request is bounded and refused the same way on both sides of
 * the wire.
 *
 * invariant: a chart is Mermaid text the model wrote, rendered by the
 * sandbox worker's own headless Chromium (apps/worker-sandbox/src/charts.ts)
 * into an SVG, a PNG or a PDF. The model writes text and gets back a file,
 * the platform's rule everywhere: never bytes as arguments.
 *
 * invariant: pure. No I/O, no Mermaid, no browser.
 */

import { isRecord } from '@renkei/guards';

/** why: longer than any diagram worth drawing in one go; a novel of Mermaid is a mistake. */
export const CHART_SOURCE_MAX_CHARS = 50_000;

export const CHART_MEDIA_TYPES = {
  png: 'image/png',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
} as const;

export type ChartFormat = keyof typeof CHART_MEDIA_TYPES;

export const CHART_FORMATS: readonly ChartFormat[] = ['png', 'svg', 'pdf'];

export const CHART_DEFAULT_FORMAT: ChartFormat = 'png';

/** vendor: Mermaid's built-in themes. The source may still set its own with `%%{init: …}%%` or frontmatter. */
export const CHART_THEMES = ['default', 'neutral', 'dark', 'forest', 'base'] as const;

export type ChartTheme = (typeof CHART_THEMES)[number];

export const CHART_DEFAULT_THEME: ChartTheme = 'default';

/** invariant: device pixels per CSS pixel for a PNG. 1 is screen size, 2 is crisp on a retina display or a slide. */
export const CHART_SCALE_MIN = 1;
export const CHART_SCALE_MAX = 4;
export const CHART_DEFAULT_SCALE = 2;

/** invariant: CSS pixels of space around the diagram in every rendered file. */
export const CHART_PADDING_PX = 16;

/** invariant: CSS pixels; no side of a rendered chart is wider or taller than this. */
export const CHART_MAX_DIMENSION_PX = 8_000;

/** why: a render past this is abandoned, because the browser is a shared resource. */
export const CHART_RENDER_TIMEOUT_MS = 30_000;

/** invariant: renders in flight at once on one worker; the rest queue. */
export const CHART_MAX_CONCURRENT = 2;

/** invariant: a renderer with nothing to do for this long lets its browser exit. */
export const CHART_IDLE_MS = 5 * 60_000;

/** why: named colors are not accepted for a page background, because a hex is unambiguous. */
const BACKGROUND_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const CHART_DEFAULT_BACKGROUND = '#ffffff';

export interface ChartRequest {
  source: string;
  format: ChartFormat;
  theme: ChartTheme;
  /** invariant: `transparent` (PNG and SVG only; a PDF page is always painted) or a hex color. */
  background: string;
  /** invariant: PNG only, device pixels per CSS pixel. */
  scale: number;
}

export type ChartRequestRefusal = { ok: false; type: 'bad_request'; message: string };

export function isChartFormat(value: unknown): value is ChartFormat {
  return typeof value === 'string' && CHART_FORMATS.some((format) => format === value);
}

export function isChartTheme(value: unknown): value is ChartTheme {
  return typeof value === 'string' && CHART_THEMES.some((theme) => theme === value);
}

export function parseChartRequest(
  value: unknown
): { ok: true; request: ChartRequest } | ChartRequestRefusal {
  const refuse = (message: string): ChartRequestRefusal => ({
    ok: false,
    type: 'bad_request',
    message,
  });
  if (!isRecord(value)) return refuse('A chart request must be an object.');

  const source = typeof value.source === 'string' ? value.source : '';
  if (!source.trim()) return refuse('source must be the Mermaid diagram text, and not empty.');
  if (source.length > CHART_SOURCE_MAX_CHARS) {
    return refuse(
      `source is ${source.length} characters; a chart is at most ${CHART_SOURCE_MAX_CHARS}.`
    );
  }

  let format: ChartFormat = CHART_DEFAULT_FORMAT;
  if (value.format !== undefined) {
    if (!isChartFormat(value.format)) {
      return refuse(`format must be one of ${CHART_FORMATS.join(', ')}.`);
    }
    format = value.format;
  }

  let theme: ChartTheme = CHART_DEFAULT_THEME;
  if (value.theme !== undefined) {
    if (!isChartTheme(value.theme)) {
      return refuse(`theme must be one of ${CHART_THEMES.join(', ')}.`);
    }
    theme = value.theme;
  }

  let background = CHART_DEFAULT_BACKGROUND;
  if (value.background !== undefined) {
    if (typeof value.background !== 'string') {
      return refuse('background must be "transparent" or a hex color such as #ffffff.');
    }
    const trimmed = value.background.trim().toLowerCase();
    if (trimmed === 'transparent') {
      background = 'transparent';
    } else if (BACKGROUND_PATTERN.test(trimmed)) {
      background = trimmed;
    } else {
      return refuse('background must be "transparent" or a hex color such as #ffffff.');
    }
  }
  // vendor: a PDF page has no alpha channel worth the name, so it is painted.
  if (format === 'pdf' && background === 'transparent') background = CHART_DEFAULT_BACKGROUND;

  let scale = CHART_DEFAULT_SCALE;
  if (value.scale !== undefined) {
    if (
      typeof value.scale !== 'number' ||
      !Number.isInteger(value.scale) ||
      value.scale < CHART_SCALE_MIN ||
      value.scale > CHART_SCALE_MAX
    ) {
      return refuse(`scale must be a whole number from ${CHART_SCALE_MIN} to ${CHART_SCALE_MAX}.`);
    }
    scale = value.scale;
  }

  return { ok: true, request: { source, format, theme, background, scale } };
}

export function chartMediaType(format: ChartFormat): string {
  return CHART_MEDIA_TYPES[format];
}

/**
 * example: a `.png` name asked for as a PDF becomes `.pdf`.
 *
 * security: the name is a display label only. The worker validates it
 * again before storing anything under it.
 */
export function chartFilename(raw: unknown, format: ChartFormat): string {
  const name = (typeof raw === 'string' ? raw : '').trim();
  const stem = name ? name.replace(/\.(png|svg|pdf|mmd|mermaid)$/i, '') : 'chart';
  return `${stem || 'chart'}.${format}`;
}

/** why: kept here so both tools' descriptions name the same chart kinds. */
export const CHART_KINDS_HINT =
  'flowchart (boxes and arrows), xychart-beta (bar and line charts), pie, gantt, ' +
  'sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, mindmap, timeline, ' +
  'quadrantChart, sankey-beta, gitGraph, block-beta, kanban, radar-beta, treemap-beta';
