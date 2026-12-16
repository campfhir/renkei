/** invariant: everything in this folder is pure: text or cells in, a table out. */

import type { TableCell } from '@renkei/ui/pure';

export interface DataTable {
  columns: string[];
  rows: TableCell[][];
}

export type TableRead = { ok: true; table: DataTable } | { ok: false; message: string };

/** invariant: counted before the source is shaped; a file past it is said to be cut. */
export const SOURCE_MAX_ROWS = 200_000;

export const SOURCE_MAX_COLUMNS = 200;

/** example: an empty name becomes "Column 3"; a repeated one "Total", "Total (2)". */
export function columnNames(raw: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((name, index) => {
    const base = name.trim() || `Column ${index + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

/**
 * example: "1,284.50", "-3" and "12%" (as 12) are numbers; "" is null.
 *
 * invariant: a number with a leading zero ("00123", a code) stays text.
 */
export function cellOfText(text: string): TableCell {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const percent = trimmed.endsWith('%');
  const body = (percent ? trimmed.slice(0, -1) : trimmed).trim();

  if (/^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(body) || /^[-+]?\.\d+$/.test(body)) {
    const digits = body.replace(/,/g, '');
    const leadingZero = /^[-+]?0\d/.test(digits);
    const number = Number(digits);
    if (!leadingZero && Number.isFinite(number)) return number;
  }
  return trimmed;
}

export function tableText(table: DataTable): string {
  const cell = (value: TableCell) =>
    value === null
      ? ''
      : String(value)
          // why: the backslash first, so one already in the value is not read as an escape.
          .replace(/\\/g, '\\\\')
          .replace(/\|/g, '\\|')
          .replace(/\r?\n/g, ' ');
  return [
    `| ${table.columns.map(cell).join(' | ')} |`,
    `| ${table.columns.map(() => '---').join(' | ')} |`,
    ...table.rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
}

/** example: "30 Nov 2026, 14:05 UTC". */
export function readAt(now: Date): string {
  const day = now.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const time = now.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return `${day}, ${time} UTC`;
}
