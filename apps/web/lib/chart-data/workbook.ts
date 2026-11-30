/**
 * A sheet of an Excel workbook (.xlsx) as a table: its first row with
 * anything in it is the column names, the rows under it the data. A date
 * is written as a day ("2026-11-30"), or with its time when it has one; a
 * formula is its last calculated value; an error cell is empty.
 *
 * The text extracted from a spreadsheet at upload (packages/document-text)
 * is for reading and searching, and leaves dates as serial numbers; a
 * chart needs the cells themselves, so this reads the file again.
 */

import ExcelJS from 'exceljs';
import { isRecord } from '@renkei/guards';
import type { TableCell } from '@renkei/ui/pure';
import { SOURCE_MAX_COLUMNS, SOURCE_MAX_ROWS, columnNames, type TableRead } from './table';

function dateText(date: Date): string {
  const iso = date.toISOString();
  return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.replace('.000Z', 'Z');
}

/** One cell as the value a person sees in it. */
function cellOf(value: unknown): TableCell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : dateText(value);
  if (isRecord(value)) {
    // A formula: what it last came to.
    if ('result' in value) return cellOf(value.result);
    if ('formula' in value || 'sharedFormula' in value) return null;
    if ('error' in value) return null;
    // Rich text, and a link's shown text.
    if (Array.isArray(value.richText)) {
      const text = value.richText
        .map((run) => (isRecord(run) && typeof run.text === 'string' ? run.text : ''))
        .join('');
      return text.trim() === '' ? null : text.trim();
    }
    if ('text' in value) return cellOf(value.text);
  }
  return String(value);
}

/** The bytes as the buffer of their own the library reads (not a view into a larger one). */
function bufferOf(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

/** The names of a workbook's visible sheets, in order. */
export async function sheetNames(bytes: Uint8Array): Promise<string[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bufferOf(bytes));
  return workbook.worksheets
    .filter((sheet) => sheet.state === 'visible')
    .map((sheet) => sheet.name);
}

/**
 * One sheet as a table: the sheet named (whatever its letters' case), or
 * the first visible one.
 */
export async function readWorkbook(bytes: Uint8Array, sheetName?: string): Promise<TableRead> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bufferOf(bytes));
  } catch {
    return { ok: false, message: 'The file could not be read as an Excel workbook (.xlsx).' };
  }
  const visible = workbook.worksheets.filter((sheet) => sheet.state === 'visible');
  const wanted = sheetName?.trim().toLowerCase();
  const sheet = wanted
    ? workbook.worksheets.find((candidate) => candidate.name.toLowerCase() === wanted)
    : visible[0];
  if (!sheet) {
    const names = visible.map((candidate) => `"${candidate.name}"`).join(', ');
    return {
      ok: false,
      message: wanted
        ? `No sheet named "${sheetName}". The workbook's sheets are: ${names}.`
        : 'The workbook has no visible sheet.',
    };
  }
  const width = Math.min(sheet.columnCount, SOURCE_MAX_COLUMNS);
  let header: string[] | null = null;
  const rows: TableCell[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (rows.length >= SOURCE_MAX_ROWS) return;
    const cells: TableCell[] = [];
    for (let column = 1; column <= width; column += 1)
      cells.push(cellOf(row.getCell(column).value));
    if (cells.every((cell) => cell === null)) return;
    if (header === null) header = cells.map((cell) => (cell === null ? '' : String(cell)));
    else rows.push(cells);
  });
  if (header === null) return { ok: false, message: `Sheet "${sheet.name}" is empty.` };
  if (rows.length === 0) {
    return { ok: false, message: `Sheet "${sheet.name}" has a header row and no rows under it.` };
  }
  // Columns with no name and nothing in them (formatting past the data) are dropped.
  const names: string[] = header;
  const kept = names
    .map((name, index) => index)
    .filter((index) => names[index] !== '' || rows.some((row) => row[index] !== null));
  return {
    ok: true,
    table: {
      columns: columnNames(kept.map((index) => names[index])),
      rows: rows.map((row) => kept.map((index) => row[index])),
    },
  };
}
