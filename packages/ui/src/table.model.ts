/**
 * A table of data a person can sort, search and page through, with
 * nothing drawn (table.tsx draws it). Rows are arrays of cells in the
 * columns' order, as a query answers them.
 */

export type TableCell = string | number | boolean | null;

export interface TableState {
  /** The column sorted by, or null for the order the rows came in. */
  sortColumn: number | null;
  descending: boolean;
  /** What the search box says. */
  query: string;
  /** The page shown, from 0. */
  page: number;
}

export type TableAction =
  | { type: 'headerPressed'; column: number }
  | { type: 'searched'; query: string }
  | { type: 'pageTurned'; page: number };

export const initialTable: TableState = {
  sortColumn: null,
  descending: false,
  query: '',
  page: 0,
};

export function tableReducer(state: TableState, action: TableAction): TableState {
  switch (action.type) {
    case 'headerPressed':
      // A first press sorts up, a second down, a third puts the rows back.
      if (state.sortColumn !== action.column) {
        return { ...state, sortColumn: action.column, descending: false, page: 0 };
      }
      if (!state.descending) return { ...state, descending: true, page: 0 };
      return { ...state, sortColumn: null, descending: false, page: 0 };
    case 'searched':
      return { ...state, query: action.query, page: 0 };
    case 'pageTurned':
      return { ...state, page: Math.max(0, action.page) };
  }
}

/** A cell as text: an empty cell is nothing, a number has its thousands apart. */
export function cellText(cell: TableCell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? cell.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '';
  }
  return String(cell);
}

/** Numbers before text, each in its own order; empty cells last whichever way the sort runs. */
function compareCells(a: TableCell, b: TableCell): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return String(a).localeCompare(String(b), 'en-US', { numeric: true, sensitivity: 'base' });
}

/** The rows the search keeps, in the order the sort gives them. */
export function visibleRows(
  rows: readonly (readonly TableCell[])[],
  state: TableState
): (readonly TableCell[])[] {
  const query = state.query.trim().toLowerCase();
  const kept = query
    ? rows.filter((row) => row.some((cell) => cellText(cell).toLowerCase().includes(query)))
    : [...rows];
  const column = state.sortColumn;
  if (column === null) return kept;
  const direction = state.descending ? -1 : 1;
  // Indexed, so rows that tie keep the order they came in.
  return kept
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const left = a.row[column] ?? null;
      const right = b.row[column] ?? null;
      if (left === null && right === null) return a.index - b.index;
      if (left === null) return 1;
      if (right === null) return -1;
      return direction * compareCells(left, right) || a.index - b.index;
    })
    .map((entry) => entry.row);
}

export interface TablePage {
  rows: (readonly TableCell[])[];
  /** The page actually shown: the last one, when the state asks for one past it. */
  page: number;
  pages: number;
  /** How many rows the search kept, of all of them. */
  matching: number;
  /** "1–25 of 312". */
  range: string;
}

/** One page of what the search and sort leave. */
export function tablePage(
  rows: readonly (readonly TableCell[])[],
  state: TableState,
  pageSize: number
): TablePage {
  const visible = visibleRows(rows, state);
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Math.min(state.page, pages - 1);
  const start = page * pageSize;
  const shown = visible.slice(start, start + pageSize);
  return {
    rows: shown,
    page,
    pages,
    matching: visible.length,
    range:
      shown.length === 0
        ? '0 of 0'
        : `${start + 1}–${start + shown.length} of ${visible.length.toLocaleString('en-US')}`,
  };
}

/** Whether every filled cell of a column is a number, so it is set to the right. */
export function isNumericColumn(rows: readonly (readonly TableCell[])[], column: number): boolean {
  let seen = false;
  for (const row of rows) {
    const cell = row[column] ?? null;
    if (cell === null) continue;
    if (typeof cell !== 'number') return false;
    seen = true;
  }
  return seen;
}
