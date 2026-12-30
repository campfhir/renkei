/**
 * Comma- and tab-separated files (.csv, .tsv): one grid, no sheets. The
 * file is its cells, addressed as a spreadsheet does (`B2`); a cell
 * written here is quoted only when it has to be, and every cell the edit
 * does not name is written back as it was read. The file keeps its
 * separator, its line endings, its byte-order mark and whether it ended
 * with a line break.
 */

import { columnName, parseCell, summarize, type Done } from './pure';
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
} from './types';

/** The one part's id: the file is the table. */
const TABLE = 'table';
/** How much of the table the grid lists, as a workbook's sheet does. */
const MAX_ROWS = 200;
const MAX_COLUMNS = 26;
/** A file past this many cells is not taken apart here. */
const MAX_CELLS = 2_000_000;

interface Table {
  bom: boolean;
  separator: ',' | '\t' | ';';
  newline: '\r\n' | '\n';
  endsWithNewline: boolean;
  rows: string[][];
}

function separatorOf(text: string, extension: string): Table['separator'] {
  if (extension === 'tsv') return '\t';
  // A CSV from a locale that writes 1,5 for a number separates with semicolons.
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/));
  const count = (mark: string) => firstLine.split(mark).length - 1;
  return count(';') > count(',') ? ';' : ',';
}

export function parseDelimited(source: string, extension: string): Table {
  const bom = source.startsWith('\uFEFF');
  const text = bom ? source.slice(1) : source;
  const separator = separatorOf(text, extension);
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let cells = 0;
  let index = 0;
  // True right after a line break: nothing of a next row has been read.
  let atLineStart = true;
  const endCell = () => {
    row.push(cell);
    cell = '';
    cells += 1;
    if (cells > MAX_CELLS) throw new EditError('UNREADABLE', 'The file is too large to edit here.');
  };
  while (index < text.length) {
    const char = text[index];
    const lineBreak = !quoted && (char === '\n' || char === '\r');
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 2;
      } else if (char === '"') {
        quoted = false;
        index += 1;
      } else {
        cell += char;
        index += 1;
      }
    } else if (char === '"' && cell === '') {
      quoted = true;
      index += 1;
    } else if (char === separator) {
      endCell();
      index += 1;
    } else if (char === '\n' || char === '\r') {
      endCell();
      rows.push(row);
      row = [];
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
    } else {
      cell += char;
      index += 1;
    }
    atLineStart = lineBreak;
  }
  const endsWithNewline = text.length > 0 && atLineStart;
  if (!endsWithNewline && text.length > 0) {
    endCell();
    rows.push(row);
  }
  return { bom, separator, newline, endsWithNewline, rows };
}

export function serializeDelimited(table: Table): string {
  const needsQuotes = new RegExp(
    `["\\r\\n${table.separator === '\t' ? '\\t' : table.separator}]|^\\s|\\s$`
  );
  const lines = table.rows.map((row) =>
    row
      .map((cell) => (needsQuotes.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
      .join(table.separator)
  );
  const body = lines.join(table.newline);
  return `${table.bom ? '\uFEFF' : ''}${body}${table.endsWithNewline && lines.length > 0 ? table.newline : ''}`;
}

function outlineOf(table: Table): DocumentOutline {
  let width = 0;
  for (const row of table.rows) width = Math.max(width, row.length);
  // Room to type past the data, to the grid's edge.
  const rowCount = Math.min(Math.max(table.rows.length + 3, 8), MAX_ROWS);
  const columnCount = Math.min(Math.max(width + 2, 6), MAX_COLUMNS);
  const rows: string[][] = [];
  for (let row = 0; row < rowCount; row += 1) {
    const line: string[] = [];
    for (let column = 0; column < columnCount; column += 1) {
      line.push(table.rows[row]?.[column] ?? '');
    }
    rows.push(line);
  }
  return {
    kind: 'table',
    parts: [
      {
        id: TABLE,
        label: 'Table',
        layout: null,
        fields: [],
        notes: null,
        grid: {
          columns: Array.from({ length: columnCount }, (_, index) => columnName(index)),
          firstRow: 1,
          rows,
          truncated: table.rows.length > MAX_ROWS || width > MAX_COLUMNS,
        },
        editable: true,
      },
    ],
    layouts: [],
    supports: ['setText', 'insertRows', 'removeRows', 'insertColumns', 'removeColumns'],
  };
}

function setCell(table: Table, reference: string, text: string): void {
  const at = parseCell(reference);
  if (!at) throw new EditError('NO_SUCH_TARGET', 'That is not a cell.');
  if (at.row > table.rows.length && text === '') return;
  while (table.rows.length < at.row) table.rows.push([]);
  const row = table.rows[at.row - 1];
  if (at.column >= row.length && text === '') return;
  while (row.length <= at.column) row.push('');
  row[at.column] = text.replace(/\r\n?/g, '\n');
}

function editorFor(extension: 'csv' | 'tsv'): DocumentEditor {
  const read = (bytes: Uint8Array): Table => {
    let source: string;
    try {
      source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new EditError('UNREADABLE', 'The file is not UTF-8 text, and is not edited here.');
    }
    return parseDelimited(source, extension);
  };
  return {
    kind: 'table',
    extensions: [extension],
    async read(bytes) {
      return outlineOf(read(bytes));
    },
    async apply(bytes, ops: EditOp[]): Promise<AppliedEdit> {
      const table = read(bytes);
      const before = table.rows.length;
      const done: Done[] = [];
      for (const op of ops) {
        if (op.op === 'add' || op.part !== TABLE) {
          throw new EditError('UNSUPPORTED', 'A table does not take that change.');
        }
        if (op.op === 'setText') {
          setCell(table, op.field, op.text);
          done.push({ op: op.op, text: 'Edited the table' });
        } else if (op.op === 'insertRows' || op.op === 'removeRows') {
          const remove = op.op === 'removeRows';
          if (remove) table.rows.splice(op.at - 1, op.count);
          else if (op.at <= table.rows.length) {
            // A new line is as wide as the first, so every line still has its columns.
            const width = table.rows[0]?.length ?? 0;
            table.rows.splice(
              op.at - 1,
              0,
              ...Array.from({ length: op.count }, () => Array.from({ length: width }, () => ''))
            );
          }
          done.push({ op: op.op, text: remove ? 'Removed rows' : 'Added rows' });
        } else if (op.op === 'insertColumns' || op.op === 'removeColumns') {
          const remove = op.op === 'removeColumns';
          for (const row of table.rows) {
            if (remove) row.splice(op.at - 1, op.count);
            else if (op.at <= row.length) {
              row.splice(op.at - 1, 0, ...Array.from({ length: op.count }, () => ''));
            }
          }
          done.push({ op: op.op, text: remove ? 'Removed columns' : 'Added columns' });
        } else {
          throw new EditError('UNSUPPORTED', 'A table does not take that change.');
        }
      }
      // Rows this edit added and left empty are not written: the file grows no blank lines.
      while (
        table.rows.length > before &&
        table.rows[table.rows.length - 1].every((cell) => cell === '')
      ) {
        table.rows.pop();
      }
      return {
        bytes: new TextEncoder().encode(serializeDelimited(table)),
        outline: outlineOf(table),
        summary: summarize(done),
        moved: {},
      };
    },
  };
}

export const csvEditor = editorFor('csv');
export const tsvEditor = editorFor('tsv');
