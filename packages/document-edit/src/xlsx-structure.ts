/**
 * A sheet's rows and columns put in, taken out and sized. Everything
 * that names a cell follows: the cells themselves, formulas on every
 * sheet, the workbook's defined names, merged cells, the ranges
 * formatting and validation apply to, links, the filter, where a chart
 * sits and the cells it draws.
 *
 * A formula written once for a range (a shared formula) is first written
 * out for each of its cells, on every sheet: one text cannot say what
 * its cells read once a row has come between them. A sheet that holds an
 * Excel table, a pivot table or a formula that fills a range is refused:
 * those keep their own account of their cells, and are not rewritten
 * here.
 */

import type { OfficePackage } from './package';
import { parseCell, columnName } from './pure';
import {
  movedIndex,
  movedSpan,
  shiftArea,
  shiftAreas,
  shiftFormula,
  translateFormula,
} from './refs';
import type { Shift } from './refs';
import { EditError } from './types';
import {
  attr,
  child,
  clone,
  el,
  elements,
  isElement,
  removeAttr,
  removeChild,
  setAttr,
  textNode,
  textOf,
  type XmlElement,
} from './xml';

export interface StructureBook {
  pack: OfficePackage;
  /** The workbook part's root. */
  root: XmlElement;
  sheets: readonly { name: string; part: string }[];
}

const local = (name: string): string => name.slice(name.indexOf(':') + 1);

/** Every element under `parent` with this name, whatever its prefix. */
function under(parent: XmlElement, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (element: XmlElement) => {
    for (const node of element.children) {
      if (!isElement(node)) continue;
      if (local(node.name) === name) found.push(node);
      walk(node);
    }
  };
  walk(parent);
  return found;
}

const setFormula = (formula: XmlElement, text: string): void => {
  if (text !== textOf(formula)) formula.children = [textNode(text)];
};

async function refuseWhatKeepsItsOwnCells(
  book: StructureBook,
  sheet: { part: string },
  root: XmlElement
): Promise<void> {
  const tables = child(root, 'tableParts');
  const relationships = await book.pack.relationships(sheet.part);
  if (
    (tables && elements(tables).length > 0) ||
    relationships.some((relationship) => relationship.kind === 'table')
  ) {
    throw new EditError(
      'UNSUPPORTED',
      'This sheet holds a table, so rows and columns are not added or removed here.'
    );
  }
  if (relationships.some((relationship) => relationship.kind === 'pivotTable')) {
    throw new EditError(
      'UNSUPPORTED',
      'This sheet holds a pivot table, so rows and columns are not added or removed here.'
    );
  }
  const data = child(root, 'sheetData');
  const filling = data
    ? under(data, 'f').some((formula) => ['array', 'dataTable'].includes(attr(formula, 't') ?? ''))
    : false;
  if (filling) {
    throw new EditError(
      'UNSUPPORTED',
      'This sheet holds a formula that fills a range, so rows and columns are not added or removed here.'
    );
  }
}

/** Writes each shared formula out in every cell that shares it. */
function writeOutSharedFormulas(root: XmlElement): void {
  const data = child(root, 'sheetData');
  if (!data) return;
  const masters = new Map<string, { text: string; row: number; column: number }>();
  for (const row of elements(data, 'row')) {
    for (const cell of elements(row, 'c')) {
      const formula = child(cell, 'f');
      if (!formula || attr(formula, 't') !== 'shared') continue;
      const at = parseCell(attr(cell, 'r') ?? '');
      const group = attr(formula, 'si') ?? '';
      const text = textOf(formula);
      if (at && text !== '') masters.set(group, { text, row: at.row, column: at.column });
      const master = masters.get(group);
      if (at && master && text === '') {
        formula.children = [
          textNode(translateFormula(master.text, at.row - master.row, at.column - master.column)),
        ];
      }
      removeAttr(formula, 't');
      removeAttr(formula, 'si');
      removeAttr(formula, 'ref');
    }
  }
}

function shiftCells(root: XmlElement, shift: Shift): void {
  const data = child(root, 'sheetData');
  if (!data) return;
  for (const row of elements(data, 'row')) {
    removeAttr(row, 'spans');
    const number = Number(attr(row, 'r'));
    const rowNow = shift.axis === 'row' ? movedIndex(number, shift) : number;
    if (rowNow === null) {
      removeChild(data, row);
      continue;
    }
    if (rowNow !== number) setAttr(row, 'r', String(rowNow));
    for (const cell of elements(row, 'c')) {
      const at = parseCell(attr(cell, 'r') ?? '');
      if (!at) continue;
      const columnNow = shift.axis === 'column' ? movedIndex(at.column + 1, shift) : at.column + 1;
      if (columnNow === null) removeChild(row, cell);
      else setAttr(cell, 'r', `${columnName(columnNow - 1)}${rowNow}`);
    }
  }
}

/** The containers that may not be left empty, and say how many they hold. */
const COUNTED = ['mergeCells', 'hyperlinks', 'dataValidations'];

function shiftAreasOf(root: XmlElement, shift: Shift): void {
  const walk = (parent: XmlElement) => {
    for (const node of [...parent.children]) {
      if (!isElement(node) || node.name === 'sheetData') continue;
      const name = local(node.name);
      let gone = false;
      for (const key of ['ref', 'sqref']) {
        const value = attr(node, key);
        if (value === null) continue;
        const moved = key === 'sqref' ? shiftAreas(value, shift) : shiftArea(value, shift);
        if (moved === null) gone = true;
        else setAttr(node, key, moved);
      }
      // Cells merged into one that are down to one cell are merged no more.
      const merged = name === 'mergeCell' ? (attr(node, 'ref') ?? '').split(':') : [];
      if (merged.length === 2 && merged[0] === merged[1]) gone = true;
      if (gone && name === 'dimension') setAttr(node, 'ref', 'A1');
      else if (gone) {
        removeChild(parent, node);
        continue;
      }
      for (const key of ['activeCell', 'topLeftCell']) {
        const value = attr(node, key);
        const moved = value === null ? null : shiftArea(value, shift);
        if (moved !== null) setAttr(node, key, moved);
      }
      walk(node);
    }
  };
  walk(root);
  for (const name of COUNTED) {
    const container = child(root, name);
    if (!container) continue;
    const held = elements(container).length;
    if (held === 0) removeChild(root, container);
    else if (attr(container, 'count') !== null) setAttr(container, 'count', String(held));
  }
}

function shiftColumnWidths(root: XmlElement, shift: Shift): void {
  const columns = child(root, 'cols');
  if (!columns || shift.axis !== 'column') return;
  for (const column of elements(columns, 'col')) {
    const span = movedSpan(Number(attr(column, 'min')), Number(attr(column, 'max')), shift);
    if (!span) removeChild(columns, column);
    else {
      setAttr(column, 'min', String(span[0]));
      setAttr(column, 'max', String(span[1]));
    }
  }
  if (elements(columns).length === 0) removeChild(root, columns);
}

/** What is drawn on the sheet is held from a cell to a cell, both counted from 0. */
async function shiftDrawings(pack: OfficePackage, part: string, shift: Shift): Promise<void> {
  for (const drawing of await pack.relationships(part)) {
    if (drawing.kind !== 'drawing' || drawing.external || !pack.has(drawing.target)) continue;
    for (const anchor of elements(await pack.root(drawing.target))) {
      for (const corner of elements(anchor)) {
        if (!['from', 'to'].includes(local(corner.name))) continue;
        const index = elements(corner).find(
          (element) => local(element.name) === (shift.axis === 'row' ? 'row' : 'col')
        );
        if (!index) continue;
        const number = Number(textOf(index)) + 1;
        // Held by a cell that went, it is held where that cell was.
        index.children = [String((movedIndex(number, shift) ?? shift.at) - 1)];
      }
    }
  }
}

async function shiftChartRanges(book: StructureBook, sheet: string, shift: Shift): Promise<void> {
  for (const other of book.sheets) {
    for (const drawing of await book.pack.relationships(other.part)) {
      if (drawing.kind !== 'drawing' || drawing.external || !book.pack.has(drawing.target))
        continue;
      for (const chart of await book.pack.relationships(drawing.target)) {
        if (chart.kind !== 'chart' || chart.external || !book.pack.has(chart.target)) continue;
        for (const formula of under(await book.pack.root(chart.target), 'f')) {
          setFormula(formula, shiftFormula(textOf(formula), sheet, false, shift));
        }
      }
    }
  }
}

/** Puts rows or columns into `sheet`, or takes them out, and has the workbook follow. */
export async function shiftSheet(
  book: StructureBook,
  sheet: { name: string; part: string },
  shift: Shift
): Promise<void> {
  const root = await book.pack.root(sheet.part);
  await refuseWhatKeepsItsOwnCells(book, sheet, root);
  for (const other of book.sheets) {
    const otherRoot = await book.pack.root(other.part);
    const own = other.part === sheet.part;
    writeOutSharedFormulas(otherRoot);
    if (own) shiftCells(otherRoot, shift);
    const data = child(otherRoot, 'sheetData');
    for (const formula of data ? under(data, 'f') : []) {
      setFormula(formula, shiftFormula(textOf(formula), sheet.name, own, shift));
    }
  }
  // The rules of formatting and validation are formulas too, read from the sheet they are on.
  for (const name of ['formula', 'formula1', 'formula2']) {
    for (const formula of under(root, name)) {
      setFormula(formula, shiftFormula(textOf(formula), sheet.name, true, shift));
    }
  }
  for (const name of under(book.root, 'definedName')) {
    setFormula(name, shiftFormula(textOf(name), sheet.name, false, shift));
  }
  shiftAreasOf(root, shift);
  shiftColumnWidths(root, shift);
  await shiftDrawings(book.pack, sheet.part, shift);
  await shiftChartRanges(book, sheet.name, shift);
}

// ── Column widths ───────────────────────────────────────────────────────

/** Excel sizes a column in characters of the default font; the grid in pixels. */
const CHARACTER_PX = 7;
const PADDING_PX = 5;
export const MIN_COLUMN_PX = 24;
export const MAX_COLUMN_PX = 800;

/** The width each of the first `count` columns was given, in pixels; null where it is the default. */
export function columnWidths(root: XmlElement, count: number): (number | null)[] {
  const widths: (number | null)[] = Array.from({ length: count }, () => null);
  for (const column of elements(child(root, 'cols') ?? el('none'), 'col')) {
    const width = Number(attr(column, 'width'));
    if (!Number.isFinite(width) || width <= 0 || attr(column, 'hidden') === '1') continue;
    const last = Math.min(Number(attr(column, 'max')), count);
    for (let index = Number(attr(column, 'min')); index <= last; index += 1) {
      if (index >= 1) widths[index - 1] = Math.round(width * CHARACTER_PX + PADDING_PX);
    }
  }
  return widths;
}

/** Gives column `column` (from 1) a width in pixels. */
export function setColumnWidth(root: XmlElement, column: number, pixels: number): void {
  const px = Math.min(MAX_COLUMN_PX, Math.max(MIN_COLUMN_PX, Math.round(pixels)));
  const width = String(Math.round(((px - PADDING_PX) / CHARACTER_PX) * 100) / 100);
  let columns = child(root, 'cols');
  if (!columns) {
    columns = el('cols');
    // The schema puts the widths right before the cells.
    const data = child(root, 'sheetData');
    const index = data ? root.children.indexOf(data) : root.children.length;
    root.children.splice(index, 0, columns);
  }
  const all = elements(columns, 'col');
  const holder = all.find(
    (candidate) =>
      Number(attr(candidate, 'min')) <= column && Number(attr(candidate, 'max')) >= column
  );
  const sized = holder ? clone(holder) : el('col');
  setAttr(sized, 'min', String(column));
  setAttr(sized, 'max', String(column));
  setAttr(sized, 'width', width);
  setAttr(sized, 'customWidth', '1');
  const next: XmlElement[] = [];
  for (const candidate of all) {
    if (candidate !== holder) {
      next.push(candidate);
      continue;
    }
    // One width given to a run of columns is split around the one resized.
    const min = Number(attr(candidate, 'min'));
    const max = Number(attr(candidate, 'max'));
    if (min < column) {
      const before = clone(candidate);
      setAttr(before, 'max', String(column - 1));
      next.push(before);
    }
    next.push(sized);
    if (max > column) {
      const after = clone(candidate);
      setAttr(after, 'min', String(column + 1));
      next.push(after);
    }
  }
  if (!holder) next.push(sized);
  next.sort((left, right) => Number(attr(left, 'min')) - Number(attr(right, 'min')));
  columns.children = next;
}
