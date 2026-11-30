/**
 * Shaping a table before it is drawn, in a few fixed steps: keep some
 * columns, group the rows by one or two columns and total the others,
 * sort, and keep the first N. Enough to turn a file of raw rows into the
 * few a chart shows; anything cleverer is a calculation, and belongs to
 * whoever is asking.
 *
 * The steps run in that order whatever order they are written in.
 */

import { isRecord } from '@renkei/guards';
import type { TableCell } from '@renkei/ui/pure';
import type { DataTable, TableRead } from './table';

export const AGGREGATES = ['sum', 'average', 'count', 'min', 'max'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

export interface Measure {
  /** The column totalled; not needed for a count of rows. */
  column: string | null;
  how: Aggregate;
  /** The name of the column it makes: "Sum of Amount" unless given. */
  as: string;
}

export interface Shape {
  /** The columns kept, in this order; null for all of them. */
  columns: string[] | null;
  /** The columns whose values make the groups; empty for no grouping. */
  groupBy: string[];
  measures: Measure[];
  sort: { column: string; descending: boolean } | null;
  /** The most rows kept, from the top; null for all. */
  limit: number | null;
}

export const NO_SHAPE: Shape = {
  columns: null,
  groupBy: [],
  measures: [],
  sort: null,
  limit: null,
};

export type ShapeParse = { ok: true; shape: Shape } | { ok: false; message: string };

const VERB: Record<Aggregate, string> = {
  sum: 'Sum of',
  average: 'Average',
  count: 'Count of',
  min: 'Lowest',
  max: 'Highest',
};

function isAggregate(value: unknown): value is Aggregate {
  return AGGREGATES.some((how) => how === value);
}

function names(value: unknown): string[] | null {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (Array.isArray(value) && value.every((name) => typeof name === 'string' && name.trim())) {
    return value.map((name) => String(name).trim());
  }
  return null;
}

/** A shape as it is asked for (a tool's `shape` input), checked. */
export function parseShape(input: unknown): ShapeParse {
  if (input === undefined || input === null) return { ok: true, shape: NO_SHAPE };
  if (!isRecord(input)) return { ok: false, message: 'shape must be an object.' };

  let columns: string[] | null = null;
  if (input.columns !== undefined && input.columns !== null) {
    columns = names(input.columns);
    if (!columns || columns.length === 0) {
      return { ok: false, message: 'shape.columns must list the columns to keep.' };
    }
  }
  let groupBy: string[] = [];
  if (input.group_by !== undefined && input.group_by !== null) {
    const given = names(input.group_by);
    if (!given || given.length === 0 || given.length > 2) {
      return { ok: false, message: 'shape.group_by names one column, or two.' };
    }
    groupBy = given;
  }
  const measures: Measure[] = [];
  if (input.measures !== undefined && input.measures !== null) {
    if (!Array.isArray(input.measures)) {
      return { ok: false, message: 'shape.measures must be a list.' };
    }
    for (const entry of input.measures) {
      if (!isRecord(entry) || !isAggregate(entry.how)) {
        return {
          ok: false,
          message: `Each measure needs how: one of ${AGGREGATES.join(', ')}.`,
        };
      }
      const column =
        typeof entry.column === 'string' && entry.column.trim() ? entry.column.trim() : null;
      if (!column && entry.how !== 'count') {
        return { ok: false, message: `A ${entry.how} needs the column it is taken over.` };
      }
      const as =
        typeof entry.as === 'string' && entry.as.trim()
          ? entry.as.trim()
          : column
            ? `${VERB[entry.how]} ${column}`
            : 'Count';
      measures.push({ column, how: entry.how, as });
    }
  }
  if (groupBy.length > 0 && measures.length === 0) {
    // Grouping with nothing asked for counts the rows of each group.
    measures.push({ column: null, how: 'count', as: 'Count' });
  }
  if (measures.length > 0 && groupBy.length === 0) {
    return { ok: false, message: 'shape.measures needs shape.group_by: what to total by.' };
  }
  let sort: Shape['sort'] = null;
  if (input.sort !== undefined && input.sort !== null) {
    if (
      !isRecord(input.sort) ||
      typeof input.sort.column !== 'string' ||
      !input.sort.column.trim()
    ) {
      return { ok: false, message: 'shape.sort needs the column to sort by.' };
    }
    sort = { column: input.sort.column.trim(), descending: input.sort.descending === true };
  }
  let limit: number | null = null;
  if (input.limit !== undefined && input.limit !== null) {
    if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1) {
      return { ok: false, message: 'shape.limit must be a whole number of rows, 1 or more.' };
    }
    limit = input.limit;
  }
  return { ok: true, shape: { columns, groupBy, measures, sort, limit } };
}

function missing(table: DataTable, wanted: readonly string[]): string | null {
  const gone = wanted.filter((name) => !table.columns.includes(name));
  return gone.length === 0
    ? null
    : `No column named ${gone.map((name) => `"${name}"`).join(', ')}. The columns are: ${table.columns.join(', ')}.`;
}

/** Numbers before text, each in its own order. */
function compare(a: TableCell, b: TableCell): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return String(a).localeCompare(String(b), 'en-US', { numeric: true, sensitivity: 'base' });
}

function total(how: Aggregate, values: readonly number[], rows: number): TableCell {
  if (how === 'count') return rows;
  if (values.length === 0) return null;
  if (how === 'sum') return values.reduce((sum, value) => sum + value, 0);
  if (how === 'average') return values.reduce((sum, value) => sum + value, 0) / values.length;
  return how === 'min' ? Math.min(...values) : Math.max(...values);
}

function grouped(table: DataTable, shape: Shape): DataTable {
  const keys = shape.groupBy.map((name) => table.columns.indexOf(name));
  const groups = new Map<string, { key: TableCell[]; rows: TableCell[][] }>();
  for (const row of table.rows) {
    const key = keys.map((index) => row[index]);
    const id = JSON.stringify(key);
    const group = groups.get(id);
    if (group) group.rows.push(row);
    else groups.set(id, { key, rows: [row] });
  }
  // Groups come out in the order they were first met.
  return {
    columns: [...shape.groupBy, ...shape.measures.map((measure) => measure.as)],
    rows: [...groups.values()].map((group) => [
      ...group.key,
      ...shape.measures.map((measure) => {
        const column = measure.column === null ? -1 : table.columns.indexOf(measure.column);
        const numbers =
          column === -1
            ? []
            : group.rows
                .map((row) => row[column])
                .filter((cell): cell is number => typeof cell === 'number');
        // A count over a column counts its filled cells; with no column, the rows.
        const counted =
          column === -1
            ? group.rows.length
            : group.rows.filter((row) => row[column] !== null).length;
        return total(measure.how, numbers, counted);
      }),
    ]),
  };
}

/** The table after the shape's steps, or what in the shape does not fit this table. */
export function shapeTable(table: DataTable, shape: Shape): TableRead {
  let out = table;
  if (shape.groupBy.length > 0) {
    const wanted = [
      ...shape.groupBy,
      ...shape.measures.flatMap((measure) => (measure.column === null ? [] : [measure.column])),
    ];
    const gone = missing(out, wanted);
    if (gone) return { ok: false, message: gone };
    const taken = shape.measures.map((measure) => measure.as);
    if (new Set([...shape.groupBy, ...taken]).size !== shape.groupBy.length + taken.length) {
      return {
        ok: false,
        message: 'Two of the shaped columns would share a name; name one with "as".',
      };
    }
    out = grouped(out, shape);
  }
  if (shape.columns) {
    const gone = missing(out, shape.columns);
    if (gone) return { ok: false, message: gone };
    const picks = shape.columns.map((name) => out.columns.indexOf(name));
    out = {
      columns: [...shape.columns],
      rows: out.rows.map((row) => picks.map((index) => row[index])),
    };
  }
  if (shape.sort) {
    const gone = missing(out, [shape.sort.column]);
    if (gone) return { ok: false, message: gone };
    const column = out.columns.indexOf(shape.sort.column);
    const direction = shape.sort.descending ? -1 : 1;
    out = {
      columns: out.columns,
      // Indexed, so ties keep their order; an empty cell is last either way.
      rows: out.rows
        .map((row, index) => ({ row, index }))
        .sort((a, b) => {
          const left = a.row[column];
          const right = b.row[column];
          if (left === null && right === null) return a.index - b.index;
          if (left === null) return 1;
          if (right === null) return -1;
          return direction * compare(left, right) || a.index - b.index;
        })
        .map((entry) => entry.row),
    };
  }
  if (shape.limit !== null) out = { columns: out.columns, rows: out.rows.slice(0, shape.limit) };
  return { ok: true, table: out };
}
