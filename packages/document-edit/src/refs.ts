/**
 * The cell references in a formula's text, rewritten: moved when rows or
 * columns are put in or taken out of the sheet they name, and stepped
 * along when a formula written once for a range (a shared formula) is
 * written out for each of its cells. The formula is not parsed, only
 * walked: text in quotes, names and function names are passed over as
 * they are, so a formula this package cannot calculate is still kept
 * right.
 */

import { columnName } from './pure';

/** Rows or columns put in before `at`, or `count` of them taken out from `at` on; both count from 1. */
export interface Shift {
  axis: 'row' | 'column';
  at: number;
  count: number;
  remove: boolean;
}

interface Corner {
  /** From 1; null in a reference to whole rows. */
  column: number | null;
  /** From 1; null in a reference to whole columns. */
  row: number | null;
  columnFixed: boolean;
  rowFixed: boolean;
}

interface Reference {
  from: Corner;
  /** Null for one cell. */
  to: Corner | null;
}

const GONE = '#REF!';

const STRING = /"(?:[^"]|"")*"/y;
const QUOTED_SHEET = /'((?:[^']|'')*)'!/y;
const BARE_SHEET = /([A-Za-z_][\w.]*)!/y;
const CELLS =
  /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?(?![\w(.!])/y;
const COLUMNS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(!])/y;
const ROWS = /(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w.])/y;
const WORD = /[A-Za-z_\\][\w.]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

function columnNumber(letters: string): number {
  let number = 0;
  for (const letter of letters.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
  return number;
}

function cornerText(corner: Corner): string {
  const column =
    corner.column === null
      ? ''
      : `${corner.columnFixed ? '$' : ''}${columnName(corner.column - 1)}`;
  const row = corner.row === null ? '' : `${corner.rowFixed ? '$' : ''}${corner.row}`;
  return column + row;
}

const referenceText = (reference: Reference): string =>
  reference.to
    ? `${cornerText(reference.from)}:${cornerText(reference.to)}`
    : cornerText(reference.from);

function at(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

function readReference(
  text: string,
  index: number
): { reference: Reference; length: number } | null {
  const cells = at(CELLS, text, index);
  if (cells) {
    const from: Corner = {
      column: columnNumber(cells[2]),
      row: Number(cells[4]),
      columnFixed: cells[1] === '$',
      rowFixed: cells[3] === '$',
    };
    const to: Corner | null =
      cells[6] === undefined
        ? null
        : {
            column: columnNumber(cells[6]),
            row: Number(cells[8]),
            columnFixed: cells[5] === '$',
            rowFixed: cells[7] === '$',
          };
    return { reference: { from, to }, length: cells[0].length };
  }
  const columns = at(COLUMNS, text, index);
  if (columns) {
    const side = (fixed: string, letters: string): Corner => ({
      column: columnNumber(letters),
      row: null,
      columnFixed: fixed === '$',
      rowFixed: false,
    });
    return {
      reference: { from: side(columns[1], columns[2]), to: side(columns[3], columns[4]) },
      length: columns[0].length,
    };
  }
  const rows = at(ROWS, text, index);
  if (rows) {
    const side = (fixed: string, digits: string): Corner => ({
      column: null,
      row: Number(digits),
      columnFixed: false,
      rowFixed: fixed === '$',
    });
    return {
      reference: { from: side(rows[1], rows[2]), to: side(rows[3], rows[4]) },
      length: rows[0].length,
    };
  }
  return null;
}

/**
 * The formula with each of its references replaced by what `change`
 * makes of it: the reference and the sheet it names (null for the
 * formula's own).
 */
function mapReferences(
  formula: string,
  change: (reference: Reference, sheet: string | null) => string
): string {
  let out = '';
  let index = 0;
  while (index < formula.length) {
    const string = at(STRING, formula, index);
    if (string) {
      out += string[0];
      index += string[0].length;
      continue;
    }
    const quoted = at(QUOTED_SHEET, formula, index);
    const bare = quoted ? null : at(BARE_SHEET, formula, index);
    const prefix = quoted ?? bare;
    const sheet = quoted ? quoted[1].replace(/''/g, "'") : bare ? bare[1] : null;
    const start = index + (prefix ? prefix[0].length : 0);
    const found = readReference(formula, start);
    if (found) {
      out += (prefix ? prefix[0] : '') + change(found.reference, sheet);
      index = start + found.length;
      continue;
    }
    if (prefix) {
      out += prefix[0];
      index = start;
      continue;
    }
    const word = at(WORD, formula, index);
    if (word) {
      out += word[0];
      index += word[0].length;
      continue;
    }
    out += formula[index];
    index += 1;
  }
  return out;
}

/** Where a row or column number ends up; null when it is one of those taken out. */
export function movedIndex(index: number, shift: Shift): number | null {
  if (!shift.remove) return index >= shift.at ? index + shift.count : index;
  if (index < shift.at) return index;
  return index >= shift.at + shift.count ? index - shift.count : null;
}

/** A span's two ends after the shift: what is left of it, or null when all of it went. */
export function movedSpan(from: number, to: number, shift: Shift): [number, number] | null {
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  if (!shift.remove) return [movedIndex(low, shift) ?? low, movedIndex(high, shift) ?? high];
  const last = shift.at + shift.count - 1;
  if (low >= shift.at && high <= last) return null;
  const start = low >= shift.at && low <= last ? shift.at : (movedIndex(low, shift) ?? low);
  const end = high >= shift.at && high <= last ? shift.at - 1 : (movedIndex(high, shift) ?? high);
  return [start, end];
}

function shifted(reference: Reference, shift: Shift): string {
  const pick = (corner: Corner) => (shift.axis === 'row' ? corner.row : corner.column);
  const put = (corner: Corner, value: number): Corner =>
    shift.axis === 'row' ? { ...corner, row: value } : { ...corner, column: value };
  const from = pick(reference.from);
  if (from === null) return referenceText(reference);
  if (!reference.to) {
    const moved = movedIndex(from, shift);
    return moved === null ? GONE : cornerText(put(reference.from, moved));
  }
  const to = pick(reference.to);
  if (to === null) return referenceText(reference);
  const span = movedSpan(from, to, shift);
  if (!span) return GONE;
  const [low, high] = from <= to ? span : [span[1], span[0]];
  return referenceText({ from: put(reference.from, low), to: put(reference.to, high) });
}

/**
 * `formula` after rows or columns were put into, or taken out of, the
 * sheet called `sheet`. `own` says the formula is on that sheet, so its
 * references that name no sheet are to it. A reference to something
 * taken out reads `#REF!`, as Excel leaves it.
 */
export function shiftFormula(formula: string, sheet: string, own: boolean, shift: Shift): string {
  const name = sheet.toLowerCase();
  return mapReferences(formula, (reference, named) => {
    const applies = named === null ? own : named.toLowerCase() === name;
    return applies ? shifted(reference, shift) : referenceText(reference);
  });
}

/**
 * A cell or block of cells (`B2`, `A1:C3`) after the shift; null when
 * all of it was taken out.
 */
export function shiftArea(area: string, shift: Shift): string | null {
  const found = readReference(area, 0);
  if (!found || found.length !== area.length) return area;
  const moved = shifted(found.reference, shift);
  return moved === GONE ? null : moved;
}

/** A list of areas separated by spaces (`A1:B2 D4`), each shifted; null when none is left. */
export function shiftAreas(areas: string, shift: Shift): string | null {
  const kept: string[] = [];
  for (const area of areas.split(/\s+/).filter(Boolean)) {
    const moved = shiftArea(area, shift);
    if (moved !== null) kept.push(moved);
  }
  return kept.length > 0 ? kept.join(' ') : null;
}

/**
 * A formula written for one cell as it reads `rows` down and `columns`
 * across: each part of a reference not held with `$` steps along.
 */
export function translateFormula(formula: string, rows: number, columns: number): string {
  const step = (corner: Corner): Corner | null => {
    const row = corner.row === null || corner.rowFixed ? corner.row : corner.row + rows;
    const column =
      corner.column === null || corner.columnFixed ? corner.column : corner.column + columns;
    if ((row !== null && row < 1) || (column !== null && column < 1)) return null;
    return { ...corner, row, column };
  };
  return mapReferences(formula, (reference) => {
    const from = step(reference.from);
    const to = reference.to ? step(reference.to) : null;
    if (!from || (reference.to && !to)) return GONE;
    return referenceText({ from, to });
  });
}
