/**
 * The part of the package with no zip or XML behind it: the types, which
 * files can be edited, checking a list of operations that came over the
 * wire, and wording what was done. A screen's model imports this.
 */

import { isRecord } from '@renkei/guards';
import { MAX_FIELD_CHARS, MAX_OPS, type DocumentKind, type EditOp, type EditOpName } from './types';

export * from './types';

const KIND_BY_EXTENSION: Record<string, DocumentKind> = {
  pptx: 'slides',
  docx: 'document',
  xlsx: 'workbook',
  csv: 'table',
  tsv: 'table',
};

/** Which kind of editable file this is by its name, or null when it is not one. */
export function editableKind(filename: string): DocumentKind | null {
  const dot = filename.lastIndexOf('.');
  if (dot === -1) return null;
  return KIND_BY_EXTENSION[filename.slice(dot + 1).toLowerCase()] ?? null;
}

/** What a part is called in each kind of file. */
export const PART_NOUN: Record<DocumentKind, string> = {
  slides: 'slide',
  document: 'paragraph',
  workbook: 'sheet',
  table: 'table',
};

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200;
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_FIELD_CHARS;

/** The operations in a JSON body, or the reason they are not a list of operations. */
export function parseOps(value: unknown): { ok: true; ops: EditOp[] } | { ok: false; why: string } {
  if (!Array.isArray(value) || value.length === 0) return { ok: false, why: 'No changes given.' };
  if (value.length > MAX_OPS) return { ok: false, why: `At most ${MAX_OPS} changes at a time.` };
  const ops: EditOp[] = [];
  for (const item of value) {
    const op = parseOp(item);
    if (!op) return { ok: false, why: 'One of the changes is not one this file takes.' };
    ops.push(op);
  }
  return { ok: true, ops };
}

function parseOp(item: unknown): EditOp | null {
  if (!isRecord(item)) return null;
  switch (item.op) {
    case 'move':
      return isId(item.part) && Number.isInteger(item.to) && Number(item.to) >= 0
        ? { op: 'move', part: item.part, to: Number(item.to) }
        : null;
    case 'remove':
    case 'duplicate':
      return isId(item.part) ? { op: item.op, part: item.part } : null;
    case 'add':
      if (item.after !== null && !isId(item.after)) return null;
      if (item.layout !== undefined && item.layout !== null && !isId(item.layout)) return null;
      if (item.text !== undefined && !isText(item.text)) return null;
      return {
        op: 'add',
        after: item.after,
        layout: item.layout ?? null,
        ...(item.text !== undefined ? { text: item.text } : {}),
      };
    case 'indent':
      return isId(item.part) && (item.by === 1 || item.by === -1)
        ? { op: 'indent', part: item.part, by: item.by }
        : null;
    case 'setText':
      return isId(item.part) && isId(item.field) && isText(item.text)
        ? { op: 'setText', part: item.part, field: item.field, text: item.text }
        : null;
    case 'setNotes':
      return isId(item.part) && isText(item.text)
        ? { op: 'setNotes', part: item.part, text: item.text }
        : null;
    case 'setLayout':
      return isId(item.part) && isId(item.layout)
        ? { op: 'setLayout', part: item.part, layout: item.layout }
        : null;
    case 'rename':
      return isId(item.part) && isId(item.name)
        ? { op: 'rename', part: item.part, name: item.name }
        : null;
    case 'insertRows':
    case 'removeRows':
    case 'insertColumns':
    case 'removeColumns':
      return isId(item.part) && isCount(item.at, LAST_ROW) && isCount(item.count, MAX_SHIFT)
        ? { op: item.op, part: item.part, at: Number(item.at), count: Number(item.count) }
        : null;
    case 'setColumnWidth':
      return isId(item.part) && isCount(item.column, LAST_COLUMN) && isCount(item.width, 2000)
        ? {
            op: 'setColumnWidth',
            part: item.part,
            column: Number(item.column),
            width: Number(item.width),
          }
        : null;
    default:
      return null;
  }
}

/** How many rows or columns one change puts in or takes out. */
const MAX_SHIFT = 1000;
const isCount = (value: unknown, most: number): boolean =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= most;

/** One thing that was done, as its editor words it ("Moved slide 3 to 1"). */
export interface Done {
  op: EditOpName;
  text: string;
}

/** A version's summary for a list of things done: the first, and how many more. */
export function summarize(done: Done[]): string {
  if (done.length === 0) return 'No changes';
  // Typing in one field is many setText operations on it; say it once.
  const distinct = [...new Set(done.map((item) => item.text))];
  if (distinct.length === 1) return distinct[0];
  const more = distinct.length - 1;
  return `${distinct[0]} and ${more} more ${more === 1 ? 'change' : 'changes'}`;
}

/** Excel's own last row and column. */
const LAST_ROW = 1_048_576;
const LAST_COLUMN = 16_384;

export function columnName(index: number): string {
  let name = '';
  for (let number = index + 1; number > 0; number = Math.floor((number - 1) / 26)) {
    name = String.fromCharCode(65 + ((number - 1) % 26)) + name;
  }
  return name;
}

/** A cell address as a row number and a column counted from 0, or null when it is not one. */
export function parseCell(reference: string): { row: number; column: number } | null {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(reference);
  if (!match) return null;
  let column = 0;
  for (const letter of match[1]) column = column * 26 + (letter.charCodeAt(0) - 64);
  const row = Number(match[2]);
  if (column > LAST_COLUMN || row > LAST_ROW) return null;
  return { row, column: column - 1 };
}
