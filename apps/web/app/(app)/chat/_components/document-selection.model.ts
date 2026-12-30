/**
 * What is selected in the file editor, and what a selection does: the
 * cells of a grid chosen by a press, a drag, Shift with the arrows, a
 * header or all at once; the slides or paragraphs chosen beside the open
 * one; what a copy of either puts on the clipboard; what a paste into a
 * grid writes; and the rows and columns a header's menu puts in or takes
 * out. Pure: the component hands it presses and clipboard text, and
 * sends the operations it answers with.
 */

import {
  columnName,
  type DocumentOutline,
  type EditOp,
  type EditOpName,
  type OutlineGrid,
  type OutlinePart,
} from '@renkei/document-edit/pure';

// ── Cells ───────────────────────────────────────────────────────────────

/** A cell by its place in the grid as listed, both from 0. */
export interface Cell {
  row: number;
  column: number;
}

export interface GridSelection {
  /** Where the selection began, which is the cell the caret is in. */
  anchor: Cell;
  /** Where it reaches. */
  focus: Cell;
  /** Whole rows, whole columns or the whole sheet, chosen by a header. */
  whole: 'rows' | 'columns' | 'all' | null;
  /** True between a press on a cell and its release. */
  dragging: boolean;
}

export type GridSelectionState = GridSelection | null;

export interface GridSize {
  rows: number;
  columns: number;
}

export type GridSelectionAction =
  | { type: 'cellPressed'; at: Cell; extend: boolean }
  /** The caret came into a cell, by a press or by the keyboard. */
  | { type: 'cellEntered'; at: Cell }
  /** The pointer, still down, came over a cell. */
  | { type: 'cellReached'; at: Cell }
  | { type: 'released' }
  | { type: 'rowPressed'; row: number; extend: boolean }
  | { type: 'columnPressed'; column: number; extend: boolean }
  | { type: 'allChosen' }
  /** Shift with an arrow: the far end moves, the near end stays. */
  | { type: 'stepped'; rows: number; columns: number; size: GridSize }
  | { type: 'cleared' };

export function gridSelectionReducer(
  state: GridSelectionState,
  action: GridSelectionAction
): GridSelectionState {
  switch (action.type) {
    case 'cellPressed':
      if (action.extend && state) {
        return { ...state, focus: action.at, whole: null, dragging: true };
      }
      return { anchor: action.at, focus: action.at, whole: null, dragging: true };
    case 'cellEntered': {
      // The caret is where the selection began: nothing new was chosen.
      const same =
        state?.whole === null &&
        state.anchor.row === action.at.row &&
        state.anchor.column === action.at.column;
      return same ? state : { anchor: action.at, focus: action.at, whole: null, dragging: false };
    }
    case 'cellReached':
      return state?.dragging && state.whole === null ? { ...state, focus: action.at } : state;
    case 'released':
      return state?.dragging ? { ...state, dragging: false } : state;
    case 'rowPressed': {
      const at = { row: action.row, column: 0 };
      if (action.extend && state?.whole === 'rows') return { ...state, focus: at };
      return { anchor: at, focus: at, whole: 'rows', dragging: false };
    }
    case 'columnPressed': {
      const at = { row: 0, column: action.column };
      if (action.extend && state?.whole === 'columns') return { ...state, focus: at };
      return { anchor: at, focus: at, whole: 'columns', dragging: false };
    }
    case 'allChosen':
      return {
        anchor: { row: 0, column: 0 },
        focus: { row: 0, column: 0 },
        whole: 'all',
        dragging: false,
      };
    case 'stepped': {
      if (!state || state.whole === 'all') return state;
      const within = (value: number, most: number) => Math.min(Math.max(value, 0), most - 1);
      return {
        ...state,
        focus: {
          row: within(state.focus.row + action.rows, action.size.rows),
          column: within(state.focus.column + action.columns, action.size.columns),
        },
      };
    }
    case 'cleared':
      return null;
  }
}

/** A block of cells, its edges included. */
export interface Rect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The cells a selection covers in a grid of this size. */
export function selectedRect(state: GridSelectionState, size: GridSize): Rect | null {
  if (!state || size.rows === 0 || size.columns === 0) return null;
  const rows = state.whole === 'columns' || state.whole === 'all';
  const columns = state.whole === 'rows' || state.whole === 'all';
  return {
    top: rows ? 0 : Math.min(state.anchor.row, state.focus.row),
    bottom: rows ? size.rows - 1 : Math.max(state.anchor.row, state.focus.row),
    left: columns ? 0 : Math.min(state.anchor.column, state.focus.column),
    right: columns ? size.columns - 1 : Math.max(state.anchor.column, state.focus.column),
  };
}

export const inRect = (rect: Rect | null, at: Cell): boolean =>
  rect !== null &&
  at.row >= rect.top &&
  at.row <= rect.bottom &&
  at.column >= rect.left &&
  at.column <= rect.right;

/** More than the one cell the caret is in: the keys and the clipboard are the selection's. */
export function severalCells(state: GridSelectionState, size: GridSize): boolean {
  const rect = selectedRect(state, size);
  return rect !== null && (rect.bottom > rect.top || rect.right > rect.left);
}

const sizeOf = (grid: OutlineGrid): GridSize => ({
  rows: grid.rows.length,
  columns: grid.columns.length,
});

/**
 * What a copy takes: the selected cells, and of whole rows, columns or
 * the sheet only as far as something is written, so a copy of a sheet is
 * not its empty margin.
 */
export function copiedCells(
  state: GridSelectionState,
  grid: OutlineGrid,
  text: (at: Cell) => string
): string[][] {
  const rect = selectedRect(state, sizeOf(grid));
  if (!rect) return [];
  let { bottom, right } = rect;
  if (state?.whole) {
    const written = (row: number, column: number) => text({ row, column }) !== '';
    const across = (row: number) => {
      for (let column = rect.left; column <= right; column += 1) {
        if (written(row, column)) return true;
      }
      return false;
    };
    const down = (column: number) => {
      for (let row = rect.top; row <= bottom; row += 1) if (written(row, column)) return true;
      return false;
    };
    while (bottom > rect.top && !across(bottom)) bottom -= 1;
    while (right > rect.left && !down(right)) right -= 1;
  }
  const cells: string[][] = [];
  for (let row = rect.top; row <= bottom; row += 1) {
    const line: string[] = [];
    for (let column = rect.left; column <= right; column += 1) line.push(text({ row, column }));
    cells.push(line);
  }
  return cells;
}

/** Cells as a spreadsheet puts them on the clipboard: tabs between, a line each, quoted where they must be. */
export function cellsToText(cells: readonly (readonly string[])[]): string {
  return cells
    .map((line) =>
      line
        .map((cell) => (/["\t\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell))
        .join('\t')
    )
    .join('\n');
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The same cells as a table, for what pastes rich text. */
export function cellsToHtml(cells: readonly (readonly string[])[]): string {
  const rows = cells.map(
    (line) => `<tr>${line.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`
  );
  return `<table>${rows.join('')}</table>`;
}

/** Clipboard text as cells: what a spreadsheet copied, or plain lines. */
export function textToCells(text: string): string[][] {
  const source = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const cells: string[][] = [];
  let line: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === '\t') {
      line.push(cell);
      cell = '';
    } else if (char === '\n') {
      line.push(cell);
      cells.push(line);
      line = [];
      cell = '';
    } else cell += char;
  }
  line.push(cell);
  cells.push(line);
  return cells;
}

/** How many cells one paste or clearing may write. */
export const MAX_PASTE_CELLS = 2000;

export type GridWrite = { ok: true; ops: EditOp[] } | { ok: false; why: string };

const TOO_MANY: GridWrite = {
  ok: false,
  why: `At most ${MAX_PASTE_CELLS.toLocaleString('en-US')} cells can be changed at once.`,
};

/**
 * What a paste writes: the copied cells from the selection's first cell
 * on, or one copied cell into every cell selected. A cell that already
 * says what is pasted is left out.
 */
export function pasteOps(
  part: OutlinePart,
  state: GridSelectionState,
  pasted: readonly (readonly string[])[],
  held: (at: Cell) => string
): GridWrite {
  const grid = part.grid;
  const rect = grid ? selectedRect(state, sizeOf(grid)) : null;
  if (!grid || !rect || pasted.length === 0) return { ok: true, ops: [] };
  const one = pasted.length === 1 && pasted[0].length === 1;
  const rows = one ? rect.bottom - rect.top + 1 : pasted.length;
  const columns = one ? rect.right - rect.left + 1 : Math.max(...pasted.map((line) => line.length));
  if (rows * columns > MAX_PASTE_CELLS) return TOO_MANY;
  const ops: EditOp[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const text = one ? pasted[0][0] : (pasted[row][column] ?? '');
      const at = { row: rect.top + row, column: rect.left + column };
      if (held(at) === text) continue;
      ops.push({ op: 'setText', part: part.id, field: cellName(grid, at), text });
    }
  }
  return { ok: true, ops };
}

/** What Delete writes over a selection: nothing, into each cell that holds something. */
export function clearOps(
  part: OutlinePart,
  state: GridSelectionState,
  held: (at: Cell) => string
): GridWrite {
  const grid = part.grid;
  const rect = grid ? selectedRect(state, sizeOf(grid)) : null;
  if (!grid || !rect) return { ok: true, ops: [] };
  const ops: EditOp[] = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    for (let column = rect.left; column <= rect.right; column += 1) {
      if (held({ row, column }) === '') continue;
      ops.push({ op: 'setText', part: part.id, field: cellName(grid, { row, column }), text: '' });
    }
  }
  return ops.length > MAX_PASTE_CELLS ? TOO_MANY : { ok: true, ops };
}

export const cellName = (grid: OutlineGrid, at: Cell): string =>
  `${columnName(at.column)}${grid.firstRow + at.row}`;

// ── Rows and columns ────────────────────────────────────────────────────

export interface StructureChoice {
  label: string;
  op: EditOp;
  danger?: boolean;
}

/**
 * What the menu of a row or column header offers for the rows or
 * columns selected, of the changes the file takes.
 */
export function structureChoices(
  part: OutlinePart,
  state: GridSelectionState,
  supports: (op: EditOpName) => boolean
): StructureChoice[] {
  const grid = part.grid;
  if (!grid || !state || (state.whole !== 'rows' && state.whole !== 'columns')) return [];
  const rows = state.whole === 'rows';
  const low = rows
    ? Math.min(state.anchor.row, state.focus.row)
    : Math.min(state.anchor.column, state.focus.column);
  const high = rows
    ? Math.max(state.anchor.row, state.focus.row)
    : Math.max(state.anchor.column, state.focus.column);
  const count = high - low + 1;
  // Rows are numbered as the sheet numbers them; columns from 1.
  const first = rows ? grid.firstRow + low : low + 1;
  const noun = rows ? 'row' : 'column';
  const what = count === 1 ? noun : `${count} ${noun}s`;
  const insert = rows ? 'insertRows' : 'insertColumns';
  const remove = rows ? 'removeRows' : 'removeColumns';
  const choices: StructureChoice[] = [];
  if (supports(insert)) {
    choices.push(
      {
        label: `Insert ${what} ${rows ? 'above' : 'left'}`,
        op: { op: insert, part: part.id, at: first, count },
      },
      {
        label: `Insert ${what} ${rows ? 'below' : 'right'}`,
        op: { op: insert, part: part.id, at: first + count, count },
      }
    );
  }
  if (supports(remove)) {
    choices.push({
      label: `Delete ${what}`,
      op: { op: remove, part: part.id, at: first, count },
      danger: true,
    });
  }
  return choices;
}

// ── Slides and paragraphs ───────────────────────────────────────────────

/** The parts chosen beside one another, and the one the choosing began at. */
export interface PartSelection {
  anchor: string | null;
  ids: readonly string[];
}

export const NO_PARTS: PartSelection = { anchor: null, ids: [] };

export type PartSelectionAction =
  /** A press with Shift takes everything from where choosing began; with Ctrl or ⌘, this one more or less. */
  | { type: 'partPressed'; part: string; how: 'range' | 'toggle'; order: readonly string[] }
  /** A plain press: nothing is chosen, and choosing will begin here. */
  | { type: 'anchored'; part: string }
  | { type: 'allChosen'; order: readonly string[] }
  | { type: 'cleared' };

export function partSelectionReducer(
  state: PartSelection,
  action: PartSelectionAction
): PartSelection {
  switch (action.type) {
    case 'partPressed': {
      if (!action.order.includes(action.part)) return state;
      if (action.how === 'toggle') {
        const ids = state.ids.includes(action.part)
          ? state.ids.filter((id) => id !== action.part)
          : [...state.ids, action.part];
        return { anchor: action.part, ids };
      }
      const from = action.order.indexOf(state.anchor ?? action.part);
      const to = action.order.indexOf(action.part);
      const start = from === -1 ? to : from;
      return {
        anchor: state.anchor ?? action.part,
        ids: action.order.slice(Math.min(start, to), Math.max(start, to) + 1),
      };
    }
    case 'anchored':
      return state.anchor === action.part && state.ids.length === 0
        ? state
        : { anchor: action.part, ids: [] };
    case 'allChosen':
      return { anchor: action.order[0] ?? null, ids: [...action.order] };
    case 'cleared':
      return state.ids.length === 0 && state.anchor === null ? state : NO_PARTS;
  }
}

const HEADING: Record<string, string> = { heading1: 'h1', heading2: 'h2', heading3: 'h3' };
const LISTS: Record<string, string> = { bullet: 'ul', numbered: 'ol' };

/**
 * The chosen parts as text and as rich text, in the file's order: a
 * document's paragraphs with their headings, lists and quotes kept; a
 * deck's slides as what each says.
 */
export function partsClip(
  outline: DocumentOutline,
  selection: PartSelection,
  text: (part: OutlinePart, field: string) => string
): { text: string; html: string } | null {
  const parts = outline.parts.filter((part) => selection.ids.includes(part.id));
  if (parts.length === 0) return null;
  const plain: string[] = [];
  const rich: string[] = [];
  let list: string | null = null;
  const endList = () => {
    if (list) rich.push(`</${list}>`);
    list = null;
  };
  for (const part of parts) {
    const said = part.fields.map((field) => text(part, field.id)).filter((line) => line !== '');
    if (outline.kind === 'slides') {
      const [title, ...rest] = said;
      plain.push(said.join('\n'));
      rich.push(
        `<h2>${escapeHtml(title ?? part.label)}</h2>${rest.map((line) => `<p>${escapeHtml(line).replace(/\n/g, '<br>')}</p>`).join('')}`
      );
      continue;
    }
    const words = said.join('\n');
    const layout = part.layout ?? '';
    const wanted = LISTS[layout] ?? null;
    if (wanted !== list) {
      endList();
      if (wanted) rich.push(`<${wanted}>`);
      list = wanted;
    }
    const inner = escapeHtml(words).replace(/\n/g, '<br>');
    if (wanted) {
      plain.push(`${'  '.repeat(part.indent ?? 0)}${wanted === 'ol' ? '1.' : '-'} ${words}`);
      rich.push(`<li>${inner}</li>`);
    } else if (HEADING[layout]) {
      plain.push(words);
      rich.push(`<${HEADING[layout]}>${inner}</${HEADING[layout]}>`);
    } else if (layout === 'quote') {
      plain.push(`> ${words}`);
      rich.push(`<blockquote>${inner}</blockquote>`);
    } else {
      plain.push(words);
      rich.push(`<p>${inner}</p>`);
    }
  }
  endList();
  return { text: plain.join(outline.kind === 'slides' ? '\n\n' : '\n'), html: rich.join('') };
}

/**
 * Lines pasted into a paragraph: the paragraphs they become after it,
 * in order. One line is not this function's: it goes into the text.
 */
export function pastedParagraphs(after: string, text: string): EditOp[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length < 2) return [];
  // Each is added right after the same paragraph, so the last goes in first.
  return lines
    .slice(0, 100)
    .reverse()
    .map((line): EditOp => ({ op: 'add', after, text: line }));
}
