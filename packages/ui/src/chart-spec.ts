/**
 * A chart as it is asked for: what kind, a table of data, and which of
 * its columns are the categories and which the values. Pure — the chat
 * tool that takes the request, the page that draws it and a Power BI
 * visual built from a query's answer all read it through here, so a
 * request the tool accepted is one the page can draw.
 *
 * The data is a table as a query answers it (`columns`, then `rows` of
 * cells in that order), so rows are bound as they came and never retyped.
 */

import { isRecord } from '@renkei/guards';
import { MAX_SERIES, type ChartData } from './chart.model';
import type { TableCell } from './table.model';

export const CHART_KINDS = [
  'bar',
  'stacked-bar',
  'horizontal-bar',
  'line',
  'area',
  'share',
  'donut',
  'stats',
  'table',
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const CHART_TITLE_MAX_CHARS = 120;
export const CHART_NOTE_MAX_CHARS = 300;
export const CHART_MAX_COLUMNS = 40;
/** The most rows a view holds: a table pages through them. */
export const CHART_MAX_ROWS = 2000;
/** The most categories each kind can show before its marks stop being readable. */
export const CHART_MAX_CATEGORIES: Record<ChartKind, number> = {
  bar: 60,
  'stacked-bar': 60,
  'horizontal-bar': 40,
  line: 500,
  area: 500,
  share: 6,
  donut: MAX_SERIES,
  stats: 8,
  table: CHART_MAX_ROWS,
};

export interface ChartSpec {
  kind: ChartKind;
  title: string;
  /** A line under the title; '' when none. */
  subtitle: string;
  columns: string[];
  rows: TableCell[][];
  /** The column whose cells name the categories; '' for a table. */
  x: string;
  /** The columns whose cells are the values, one series each. */
  series: string[];
  /** Where the data came from and when, under the chart; '' when none. */
  note: string;
}

export type ChartSpecParse = { ok: true; spec: ChartSpec } | { ok: false; message: string };

function isKind(value: unknown): value is ChartKind {
  return CHART_KINDS.some((kind) => kind === value);
}

function isCell(value: unknown): value is TableCell {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Whether every filled cell of a column is a number, and at least one is. */
function isNumeric(rows: readonly TableCell[][], column: number): boolean {
  let seen = false;
  for (const row of rows) {
    const cell = row[column];
    if (cell === null) continue;
    if (typeof cell !== 'number') return false;
    seen = true;
  }
  return seen;
}

export function parseChartSpec(input: unknown): ChartSpecParse {
  if (!isRecord(input)) return { ok: false, message: 'The chart request must be an object.' };
  const { kind, columns, rows } = input;
  if (!isKind(kind)) {
    return { ok: false, message: `kind must be one of: ${CHART_KINDS.join(', ')}.` };
  }
  if (
    !Array.isArray(columns) ||
    columns.length === 0 ||
    !columns.every((name) => typeof name === 'string' && name.trim() !== '')
  ) {
    return { ok: false, message: 'columns is required: the name of each column, in order.' };
  }
  if (columns.length > CHART_MAX_COLUMNS) {
    return { ok: false, message: `A chart takes at most ${CHART_MAX_COLUMNS} columns.` };
  }
  const names: string[] = columns.map((name) => String(name).trim());
  if (new Set(names).size !== names.length) {
    return { ok: false, message: 'Two columns have the same name; each needs its own.' };
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, message: 'rows is required: at least one row of cells.' };
  }
  if (rows.length > CHART_MAX_ROWS) {
    return {
      ok: false,
      message: `${rows.length} rows is more than a view holds (${CHART_MAX_ROWS}). Summarise the data first: group it, or keep the top rows.`,
    };
  }
  const cells: TableCell[][] = [];
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== names.length) {
      return {
        ok: false,
        message: `Row ${index + 1} must have ${names.length} cells, one per column.`,
      };
    }
    if (!row.every(isCell)) {
      return {
        ok: false,
        message: `Row ${index + 1} holds a cell that is not text, a number, true/false or null.`,
      };
    }
    cells.push([...row]);
  }

  const base = {
    kind,
    title: text(input.title, CHART_TITLE_MAX_CHARS) || 'Chart',
    subtitle: text(input.subtitle, CHART_TITLE_MAX_CHARS),
    columns: names,
    rows: cells,
    note: text(input.note, CHART_NOTE_MAX_CHARS),
  };
  if (kind === 'table') return { ok: true, spec: { ...base, x: '', series: [] } };

  // The categories: the column named, or the first.
  const x = input.x === undefined || input.x === null ? names[0] : text(input.x, 200);
  if (!names.includes(x)) {
    return { ok: false, message: `x must name a column: ${names.join(', ')}.` };
  }
  // The values: the columns named, or every column of numbers beside x.
  let series: string[];
  if (input.series === undefined || input.series === null) {
    series = names.filter((name, index) => name !== x && isNumeric(cells, index));
    if (series.length === 0) {
      return { ok: false, message: 'No column of numbers to draw; a chart needs at least one.' };
    }
  } else {
    if (!Array.isArray(input.series) || input.series.length === 0) {
      return { ok: false, message: 'series must list the value columns to draw.' };
    }
    series = input.series.map((name) => text(name, 200));
    for (const name of series) {
      const column = names.indexOf(name);
      if (column === -1 || name === x) {
        return {
          ok: false,
          message: `series must name value columns other than x: ${names.filter((other) => other !== x).join(', ')}.`,
        };
      }
      if (!isNumeric(cells, column)) {
        return {
          ok: false,
          message: `Column "${name}" is not all numbers, so it cannot be drawn.`,
        };
      }
    }
    if (new Set(series).size !== series.length) {
      return { ok: false, message: 'series names a column twice.' };
    }
  }
  if (series.length > MAX_SERIES) {
    return {
      ok: false,
      message: `${series.length} series is more than a chart tells apart (${MAX_SERIES}). Keep the largest and fold the rest into one "Other" column, or show a table.`,
    };
  }
  if ((kind === 'share' || kind === 'donut') && series.length !== 1) {
    return {
      ok: false,
      message: `A ${kind} shows one whole: name the one value column in series.`,
    };
  }
  const most = CHART_MAX_CATEGORIES[kind];
  if (cells.length > most) {
    return {
      ok: false,
      message:
        kind === 'share' || kind === 'donut'
          ? `A ${kind} reads at a glance with at most ${most} parts; ${cells.length} were given. Fold the small ones into "Other", or use horizontal-bar to compare them.`
          : `${cells.length} rows is more than a ${kind} chart shows clearly (${most}). Group the data, or use ${kind === 'line' || kind === 'area' ? 'a table' : 'a line chart or a table'}.`,
    };
  }
  return { ok: true, spec: { ...base, x, series } };
}

/** A spec's categories and series, as the chart components take them. */
export function chartDataOf(spec: ChartSpec): ChartData {
  const xColumn = spec.columns.indexOf(spec.x);
  return {
    categories: spec.rows.map((row) => {
      const cell = row[xColumn];
      return cell === null || cell === undefined ? '' : String(cell);
    }),
    series: spec.series.map((name) => {
      const column = spec.columns.indexOf(name);
      return {
        name,
        values: spec.rows.map((row) => {
          const cell = row[column];
          return typeof cell === 'number' ? cell : null;
        }),
      };
    }),
  };
}

export interface StatTile {
  label: string;
  value: number | null;
}

/**
 * The headline numbers of a `stats` view: with one row, a tile per value
 * column; with several, a tile per row, named by its category.
 */
export function statTilesOf(spec: ChartSpec): StatTile[] {
  const data = chartDataOf(spec);
  if (data.categories.length === 1) {
    return data.series.map((series) => ({ label: series.name, value: series.values[0] }));
  }
  const first = data.series[0];
  return data.categories.map((label, index) => ({ label, value: first?.values[index] ?? null }));
}

/** The question a preview offers the chat about one value a person picked. */
export function followUpQuestion(
  spec: ChartSpec,
  picked: { category: string; series: string; value: number | null }
): string {
  // A whole category was picked (a point along a line): no one series to name.
  const what =
    spec.series.length > 1 && picked.series
      ? `${picked.series} for ${picked.category}`
      : picked.category;
  return `In “${spec.title}”, tell me more about ${what}.`;
}
