/**
 * The first sheet of a workbook, or a CSV, as the corner of a spreadsheet
 * the thread draws in place of the file: the top-left window of cells,
 * with what makes a sheet read as one — column widths, bold, numbers set
 * right. Only that corner is ever drawn, so only that corner is read.
 * Values are what a reader would see: a formula worked out
 * (@renkei/document-edit, so a workbook a script wrote and nothing has
 * calculated still shows its results, and one changed since shows the new
 * ones), a date as a date, rich text flattened; never HTML (the thread
 * renders text nodes).
 */

import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { readOutline } from '@renkei/document-edit';

export const MAX_ROWS = 40;
export const MAX_COLUMNS = 15;
/** Excel's default column width, in characters. */
const DEFAULT_WIDTH = 8.43;

export interface PreviewCell {
  v: string;
  /** Bold in the file. */
  b?: true;
  /** A number (or a date): set right, as a spreadsheet does. */
  n?: true;
}

export interface PreviewSheet {
  name: string;
  rows: PreviewCell[][];
  /** Each column's width, in Excel's character units. */
  widths: number[];
  /** How many sheets the file has; only the first is drawn. */
  sheetCount: number;
}

function cellOf(value: ExcelJS.CellValue): PreviewCell {
  if (value === null || value === undefined) return { v: '' };
  if (value instanceof Date) return { v: value.toISOString().slice(0, 10), n: true };
  if (typeof value === 'number') return { v: String(value), n: true };
  if (typeof value === 'object') {
    if ('richText' in value) return { v: value.richText.map((run) => run.text).join('') };
    if ('text' in value && typeof value.text === 'string') return { v: value.text };
    if ('formula' in value || 'sharedFormula' in value || 'result' in value) {
      const result = 'result' in value ? value.result : undefined;
      if (result === undefined || result === null) {
        const formula = 'formula' in value ? value.formula : undefined;
        return { v: formula ? `=${formula}` : '' };
      }
      if (result instanceof Date) return { v: result.toISOString().slice(0, 10), n: true };
      if (typeof result === 'number') return { v: String(result), n: true };
      if (typeof result === 'object') return { v: 'error' in result ? String(result.error) : '' };
      return { v: String(result) };
    }
    if ('error' in value) return { v: String(value.error) };
    return { v: '' };
  }
  return { v: String(value) };
}

const isFormula = (value: ExcelJS.CellValue): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !(value instanceof Date) &&
  ('formula' in value || 'sharedFormula' in value);

/** A result set right, as a number is: with its sign, symbol, separators or percent. */
const FIGURE = /^[-(]?[$€£¥]?\d[\d.,]*%?\)?$|^\d{4}-\d{2}-\d{2}/;

/** What each cell of a sheet shows, by row and column; null when the workbook cannot be worked out. */
async function worksheetResults(bytes: Uint8Array, name: string): Promise<string[][] | null> {
  try {
    const outline = await readOutline('workbook.xlsx', bytes);
    return outline.parts.find((part) => part.label === name)?.grid?.values ?? null;
  } catch {
    return null;
  }
}

/** What a workbook may inflate to, summed over its entries (exceljs inflates it all in memory). */
export const MAX_XLSX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
export const MAX_XLSX_ENTRIES = 5_000;
/** Per-entry deflate ratio; real sheets of repeated cells stay well under it. */
export const MAX_XLSX_RATIO = 1_000;

/**
 * Reads only the zip's central directory and refuses an archive that would
 * inflate past the budget, before exceljs (which has no cap of its own)
 * touches it. The declared sizes are checked while inflating, so a header
 * that understates its entry fails there instead of passing here.
 */
/** The sizes an entry's header declares (jszip keeps them on its internal `_data`); 0 when absent. */
function declaredSizes(entry: unknown): { size: number; packed: number } {
  const data = typeof entry === 'object' && entry !== null && '_data' in entry ? entry._data : null;
  const read = (key: string): number =>
    typeof data === 'object' && data !== null && key in data
      ? Number(Reflect.get(data, key)) || 0
      : 0;
  return { size: read('uncompressedSize'), packed: read('compressedSize') };
}

export async function assertWorkbookWithinBudget(bytes: Uint8Array): Promise<void> {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_XLSX_ENTRIES) throw new Error('workbook has too many entries');
  let total = 0;
  for (const entry of entries) {
    const { size, packed } = declaredSizes(entry);
    if (size > 1024 * 1024 && size > Math.max(packed, 1) * MAX_XLSX_RATIO) {
      throw new Error('workbook entry compresses implausibly well');
    }
    total += size;
    if (total > MAX_XLSX_UNCOMPRESSED_BYTES) throw new Error('workbook inflates past the budget');
  }
}

export async function sheetFromXlsx(bytes: Uint8Array): Promise<PreviewSheet | null> {
  await assertWorkbookWithinBudget(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.read(Readable.from([Buffer.from(bytes)]));
  const worksheet = workbook.worksheets[0];
  if (!worksheet) return null;
  const columns = Math.max(1, Math.min(worksheet.columnCount, MAX_COLUMNS));
  const rows: PreviewCell[][] = [];
  const last = Math.min(worksheet.rowCount, MAX_ROWS);
  let results: string[][] | null | undefined;
  for (let number = 1; number <= last; number++) {
    const row = worksheet.getRow(number);
    const cells: PreviewCell[] = [];
    for (let column = 1; column <= columns; column++) {
      const cell = row.getCell(column);
      let shown = cellOf(cell.value);
      if (isFormula(cell.value)) {
        // Worked out once, and only for a sheet that has a formula in view.
        if (results === undefined) results = await worksheetResults(bytes, worksheet.name);
        const result = results?.[number - 1]?.[column - 1];
        // A function the calculator does not know: what the file last held is the better answer.
        if (result !== undefined && result !== '' && result !== '#NAME?') {
          shown = FIGURE.test(result) ? { v: result, n: true } : { v: result };
        }
      }
      cells.push(cell.font?.bold ? { ...shown, b: true } : shown);
    }
    rows.push(cells);
  }
  const widths = Array.from(
    { length: columns },
    (_, index) => worksheet.getColumn(index + 1).width ?? DEFAULT_WIDTH
  );
  return { name: worksheet.name, rows, widths, sheetCount: workbook.worksheets.length };
}

const NUMERIC = /^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?%?$/;

/** RFC 4180-ish: quoted fields, doubled quotes, CRLF or LF, a quoted newline kept. */
export function sheetFromCsv(text: string, name: string): PreviewSheet {
  const grid: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let index = 0; index < source.length && grid.length < MAX_ROWS; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      row.push(field);
      field = '';
      grid.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (grid.length < MAX_ROWS && (field !== '' || row.length > 0)) {
    row.push(field);
    grid.push(row);
  }
  const columns = Math.max(
    1,
    Math.min(Math.max(0, ...grid.map((cells) => cells.length)), MAX_COLUMNS)
  );
  const rows = grid.map((cells) =>
    Array.from({ length: columns }, (_, index): PreviewCell => {
      const value = cells[index] ?? '';
      return value !== '' && NUMERIC.test(value.trim()) ? { v: value, n: true } : { v: value };
    })
  );
  const widths = Array.from({ length: columns }, (_, index) =>
    Math.min(40, Math.max(DEFAULT_WIDTH, ...rows.map((cells) => cells[index].v.length + 1)))
  );
  return { name, rows, widths, sheetCount: 1 };
}
