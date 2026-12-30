/**
 * What a workbook's cells come to, and what its charts draw: the cells of
 * every sheet read once into a calculator (formula.ts), each cell shown
 * under its own number format, and each chart's series read from the
 * cells its references name — so a workbook nothing has calculated yet
 * (one a script wrote) still shows its results and its charts.
 *
 * Reading only: nothing here changes the file.
 */

import {
  createCalculator,
  error,
  type Calculated,
  type Calculator,
  type Scalar,
  type SourceCell,
} from './formula';
import { builtInFormat, formatValue } from './number-format';
import type { OfficePackage } from './package';
import { parseCell } from './pure';
import type { OutlineChart } from './types';
import { attr, child, descendants, elements, isElement, textOf, type XmlElement } from './xml';

interface Cell extends SourceCell {
  /** The index of the cell's format among the workbook's. */
  style: number;
}

interface SheetCells {
  name: string;
  part: string;
  cells: Map<number, Cell>;
  rows: number;
  columns: number;
}

/** One number for a row and a column: no sheet has more columns than this. */
const key = (row: number, column: number): number => row * 16_384 + column;

export interface WorkbookValues {
  /** What the cell shows: its result under its format. `column` counts from 1. */
  shown(sheet: string, row: number, column: number): string;
  /** What the cell comes to, before any format; `day` says a formula answered a day. */
  value(sheet: string, row: number, column: number): Calculated;
  /** The charts drawn on a sheet, in the order the sheet holds them. */
  charts(sheet: string): Promise<OutlineChart[]>;
}

export async function readValues(
  pack: OfficePackage,
  workbook: string,
  root: XmlElement,
  sheets: { name: string; part: string }[],
  strings: string[]
): Promise<WorkbookValues> {
  const loaded = new Map<string, SheetCells>();
  for (const sheet of sheets) {
    loaded.set(sheet.name.toLowerCase(), await readCells(pack, sheet, strings));
  }
  const formats = await readFormats(pack, workbook);

  // A name can be one sheet's own: that one wins on its sheet.
  const tabs = elements(child(root, 'sheets') ?? root, 'sheet').map((tab) =>
    (attr(tab, 'name') ?? '').toLowerCase()
  );
  const names = new Map<string, string>();
  for (const defined of elements(child(root, 'definedNames') ?? root, 'definedName')) {
    const name = (attr(defined, 'name') ?? '').toLowerCase();
    const scope = attr(defined, 'localSheetId');
    names.set(scope === null ? name : `${tabs[Number(scope)]}!${name}`, textOf(defined));
  }

  const calculator = createCalculator({
    sheet: (name) => {
      const sheet = loaded.get(name.toLowerCase());
      return sheet
        ? {
            rows: sheet.rows,
            columns: sheet.columns,
            cell: (row, column) => sheet.cells.get(key(row, column)),
          }
        : null;
    },
    name: (name, sheet) =>
      names.get(`${sheet.toLowerCase()}!${name.toLowerCase()}`) ??
      names.get(name.toLowerCase()) ??
      null,
  });

  const shown = (sheetName: string, row: number, column: number): string => {
    const cell = loaded.get(sheetName.toLowerCase())?.cells.get(key(row, column));
    if (!cell) return '';
    const { value, day } = calculator.cell(sheetName, row, column);
    return formatValue(value, formats[cell.style] ?? null, day);
  };

  return {
    shown,
    value: (sheetName, row, column) => calculator.cell(sheetName, row, column),
    async charts(sheetName) {
      const sheet = loaded.get(sheetName.toLowerCase());
      return sheet ? readCharts(pack, sheet, calculator, loaded, shown) : [];
    },
  };
}

async function readCells(
  pack: OfficePackage,
  sheet: { name: string; part: string },
  strings: string[]
): Promise<SheetCells> {
  const data = child(await pack.root(sheet.part), 'sheetData');
  const cells = new Map<number, Cell>();
  // A formula shared down a range is written once: where, by its number.
  const shared = new Map<string, { formula: string; row: number; column: number }>();
  let rows = 0;
  let columns = 0;
  for (const row of data ? elements(data, 'row') : []) {
    for (const element of elements(row, 'c')) {
      const at = parseCell(attr(element, 'r') ?? '');
      if (!at) continue;
      const column = at.column + 1;
      const cell: Cell = {
        value: heldValue(element, strings),
        style: Number(attr(element, 's')) || 0,
      };
      const formula = child(element, 'f');
      if (formula) {
        const text = textOf(formula);
        const group = attr(formula, 't') === 'shared' ? attr(formula, 'si') : null;
        if (text !== '') {
          cell.formula = text;
          if (group !== null) shared.set(group, { formula: text, row: at.row, column });
        } else if (group !== null) {
          const master = shared.get(group);
          if (master) {
            cell.formula = master.formula;
            cell.anchor = { row: master.row, column: master.column };
          }
        }
      }
      if (cell.formula === undefined && cell.value === null) continue;
      cells.set(key(at.row, column), cell);
      rows = Math.max(rows, at.row);
      columns = Math.max(columns, column);
    }
  }
  return { ...sheet, cells, rows, columns };
}

/** What a cell holds beside any formula: a number, text, true or false, an error. */
function heldValue(cell: XmlElement, strings: string[]): Scalar {
  const type = attr(cell, 't');
  if (type === 'inlineStr') {
    return descendants(cell, 't')
      .map((text) => textOf(text))
      .join('');
  }
  const held = child(cell, 'v');
  const raw = held ? textOf(held) : '';
  if (raw === '') return null;
  if (type === 's') return strings[Number(raw)] ?? '';
  if (type === 'str' || type === 'd') return raw;
  if (type === 'b') return raw === '1';
  if (type === 'e') return error(raw);
  const number = Number(raw);
  return Number.isFinite(number) ? number : raw;
}

/** The number format of each cell style, by the style's index; null for General. */
async function readFormats(pack: OfficePackage, workbook: string): Promise<(string | null)[]> {
  const rel = await pack.related(workbook, 'styles');
  if (!rel || !pack.has(rel.target)) return [];
  const styles = await pack.root(rel.target);
  const custom = new Map<string, string>();
  for (const format of elements(child(styles, 'numFmts') ?? styles, 'numFmt')) {
    custom.set(attr(format, 'numFmtId') ?? '', attr(format, 'formatCode') ?? '');
  }
  return elements(child(styles, 'cellXfs') ?? styles, 'xf').map((style) => {
    const id = attr(style, 'numFmtId') ?? '0';
    return custom.get(id) ?? builtInFormat(Number(id));
  });
}

// ── Charts ──────────────────────────────────────────────────────────────

/** A chart's parts are written with a prefix (`c:ser`) or without one: the name after it. */
const local = (name: string): string => name.slice(name.indexOf(':') + 1);
const kids = (parent: XmlElement | null, name: string): XmlElement[] =>
  parent ? elements(parent).filter((element) => local(element.name) === name) : [];
const kid = (parent: XmlElement | null, name: string): XmlElement | null =>
  kids(parent, name)[0] ?? null;

function under(parent: XmlElement | null, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (element: XmlElement) => {
    for (const node of element.children) {
      if (!isElement(node)) continue;
      if (local(node.name) === name) found.push(node);
      walk(node);
    }
  };
  if (parent) walk(parent);
  return found;
}

const val = (element: XmlElement | null): string | null => attr(element, 'val');

/** How each kind of chart Excel draws is drawn here; a kind not listed is named and not drawn. */
const DRAWN: Record<string, OutlineChart['kind']> = {
  barChart: 'bar',
  bar3DChart: 'bar',
  lineChart: 'line',
  line3DChart: 'line',
  areaChart: 'area',
  area3DChart: 'area',
  pieChart: 'donut',
  pie3DChart: 'donut',
  doughnutChart: 'donut',
};

const NAMED: Record<string, string> = {
  bar: 'Bar',
  line: 'Line',
  area: 'Area',
  pie: 'Pie',
  doughnut: 'Doughnut',
  scatter: 'Scatter',
  bubble: 'Bubble',
  radar: 'Radar',
  stock: 'Stock',
  surface: 'Surface',
  ofPie: 'Pie of pie',
};

async function readCharts(
  pack: OfficePackage,
  sheet: SheetCells,
  calculator: Calculator,
  loaded: Map<string, SheetCells>,
  shown: WorkbookValues['shown']
): Promise<OutlineChart[]> {
  const charts: OutlineChart[] = [];
  for (const drawing of await pack.relationships(sheet.part)) {
    if (drawing.kind !== 'drawing' || drawing.external || !pack.has(drawing.target)) continue;
    const rels = await pack.relationships(drawing.target);
    // Each thing drawn on the sheet is held by an anchor that says where it sits.
    for (const anchor of elements(await pack.root(drawing.target))) {
      for (const frame of under(anchor, 'chart')) {
        const rel = rels.find((candidate) => candidate.id === attr(frame, 'r:id'));
        if (!rel || rel.kind !== 'chart' || !pack.has(rel.target)) continue;
        const chart = kid(await pack.root(rel.target), 'chart');
        if (!chart) continue;
        const at = placeOf(anchor);
        charts.push({
          ...chartOf(chart, sheet.name, calculator, loaded, shown),
          ...(at ? { at } : {}),
        });
      }
    }
  }
  return charts;
}

/** A default column's width and a default row's height, in the units a drawing is sized in. */
const COLUMN_EMU = 609_600;
const ROW_EMU = 190_500;

/** Where an anchor puts what it holds: from a cell to a cell, or from a cell for a size. */
function placeOf(anchor: XmlElement): OutlineChart['at'] | null {
  const corner = (element: XmlElement | null) => {
    if (!element) return null;
    const row = Number(textOf(kid(element, 'row') ?? element));
    const column = Number(textOf(kid(element, 'col') ?? element));
    return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : null;
  };
  const from = corner(kid(anchor, 'from'));
  if (!from) return null;
  const to = corner(kid(anchor, 'to'));
  const size = kid(anchor, 'ext');
  const rows = to ? to.row - from.row : Math.round(Number(attr(size, 'cy')) / ROW_EMU);
  const columns = to ? to.column - from.column : Math.round(Number(attr(size, 'cx')) / COLUMN_EMU);
  return {
    row: from.row + 1,
    column: from.column,
    rows: Math.max(1, rows || 1),
    columns: Math.max(1, columns || 1),
  };
}

function chartOf(
  chart: XmlElement,
  sheet: string,
  calculator: Calculator,
  loaded: Map<string, SheetCells>,
  shown: WorkbookValues['shown']
): OutlineChart {
  const plots = elements(kid(chart, 'plotArea') ?? chart).filter((element) =>
    /Chart$/.test(local(element.name))
  );
  const plot = plots[0] ?? null;
  const plotName = plot ? local(plot.name) : '';
  const type = NAMED[plotName.replace(/(3D)?Chart$/, '')] ?? 'Chart';

  /** The cells a reference names, in reading order, each as its value and as it is shown. */
  const cellsOf = (reference: string | null): { value: Scalar; text: string }[] | null => {
    if (!reference) return null;
    const values = calculator.range(reference, sheet);
    const at = /^(?:'((?:[^']|'')+)'|([^!']+))!\$?([A-Za-z]{1,3})\$?(\d+)/.exec(reference);
    if (!values) return null;
    const home = at ? (at[1]?.replace(/''/g, "'") ?? at[2]) : sheet;
    const first = parseCell(at ? `${at[3]}${at[4]}` : reference.replace(/\$/g, '').split(':')[0]);
    return values.flatMap((line, down) =>
      line.map((value, across) => ({
        value,
        text:
          first && loaded.has(home.toLowerCase())
            ? shown(home, first.row + down, first.column + 1 + across)
            : formatValue(value, null),
      }))
    );
  };
  /** What a series part holds: the cells its reference names, else what the file kept of them. */
  const read = (holder: XmlElement | null): { value: Scalar; text: string }[] => {
    const source = kid(holder, 'numRef') ?? kid(holder, 'strRef') ?? kid(holder, 'multiLvlStrRef');
    const cells = cellsOf(source ? textOf(kid(source, 'f') ?? source).trim() || null : null);
    if (cells) return cells;
    const kept = under(source ?? holder, 'pt').map((point) => textOf(kid(point, 'v') ?? point));
    return kept.map((text) => {
      const number = Number(text);
      return { value: text !== '' && Number.isFinite(number) ? number : text, text };
    });
  };

  const series = kids(plot, 'ser').map((entry, index) => {
    const label = kid(entry, 'tx');
    const named = label ? (read(label)[0]?.text ?? textOf(kid(label, 'v') ?? label).trim()) : '';
    return {
      name: named || `Series ${index + 1}`,
      values: read(kid(entry, 'val')).map((cell) =>
        typeof cell.value === 'number' ? cell.value : null
      ),
      categories: read(kid(entry, 'cat')).map((cell) => cell.text),
    };
  });
  const length = Math.max(0, ...series.map((entry) => entry.values.length));
  const named = series.find((entry) => entry.categories.length > 0)?.categories ?? [];
  const categories = Array.from({ length }, (_, index) => named[index] || String(index + 1));

  const written = under(kid(kid(chart, 'title'), 'tx'), 't')
    .map((text) => textOf(text))
    .join('')
    .trim();
  let kind = plots.length === 1 ? (DRAWN[plotName] ?? null) : null;
  if (kind === 'bar') {
    const stacked = /stacked/i.test(val(kid(plot, 'grouping')) ?? '');
    if (val(kid(plot, 'barDir')) === 'bar') kind = 'horizontal-bar';
    else if (stacked) kind = 'stacked-bar';
  }
  if (series.length === 0 || length === 0) kind = null;
  return {
    title: written || (series.length === 1 ? series[0].name : ''),
    kind,
    type: plots.length > 1 ? 'Combined' : type,
    categories,
    series: series.map(({ name, values }) => ({
      name,
      values: categories.map((_, index) => values[index] ?? null),
    })),
  };
}
