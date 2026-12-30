/**
 * What every editable file type has in common.
 *
 * A file is read into an OUTLINE: an ordered list of PARTS (a deck's
 * slides, a document's paragraphs, a workbook's sheets), each with the
 * FIELDS of text a person may change. An edit is a list of OPERATIONS on
 * parts and fields, applied to the file's own bytes: what an operation
 * does not name is left exactly as it was, so a styled file keeps its
 * look. Nothing here calls a model, and nothing here knows a file type:
 * a type is one `DocumentEditor` in the registry (index.ts).
 */

/** `table` is one grid with no sheets around it: a CSV or TSV file. */
export type DocumentKind = 'slides' | 'document' | 'workbook' | 'table';

/** What a field of text is, for how the editor draws and labels it. */
export type FieldRole = 'title' | 'subtitle' | 'body' | 'text' | 'heading' | 'paragraph' | 'cell';

export interface OutlineField {
  /** Unique within its part; the same from one read to the next while the part's shape is. */
  id: string;
  role: FieldRole;
  /** Paragraphs joined by a newline. */
  text: string;
}

/** A rectangle of a sheet's cells, as text: what a person sees in each. */
export interface OutlineGrid {
  /** Column letters, left to right. */
  columns: string[];
  /** The first row's number. */
  firstRow: number;
  rows: string[][];
  /**
   * What each cell shows, beside what it holds in `rows`: a formula's
   * result, a number under its format. Absent where the two never differ.
   */
  values?: string[][];
  /** True when the sheet goes on past what is listed. */
  truncated: boolean;
  /** Each listed column's width in pixels where the file gives it one; null for the default. */
  widths?: (number | null)[];
}

/** A chart a sheet holds, as the figures it draws. */
export interface OutlineChart {
  title: string;
  /** How it is drawn; null for a kind of chart that is named and not drawn. */
  kind: 'bar' | 'stacked-bar' | 'horizontal-bar' | 'line' | 'area' | 'donut' | null;
  /** What Excel calls the kind: Bar, Line, Scatter… */
  type: string;
  /**
   * Where it sits on the sheet: the cell under its top left corner (the
   * row counted from 1, the column from 0, as a grid's are) and how many
   * rows and columns it covers. Absent for a chart pinned to no cell.
   */
  at?: { row: number; column: number; rows: number; columns: number };
  categories: string[];
  /** One value for each category; null where a cell holds no number. */
  series: { name: string; values: (number | null)[] }[];
}

export interface OutlinePart {
  id: string;
  /** What a person would call it: a slide's title, a paragraph's first words, a sheet's name. */
  label: string;
  /** One of the outline's `layouts`, where the type has them. */
  layout: string | null;
  fields: OutlineField[];
  /** Speaker notes; null where the type has none. */
  notes: string | null;
  grid: OutlineGrid | null;
  /** False for a part that can be moved or removed but not written in (a table, a picture). */
  editable: boolean;
  /** How far in the part is set, counted from 0: a list item's level, a paragraph's indent. */
  indent?: number;
  /** A sheet's charts, read-only. */
  charts?: OutlineChart[];
}

export interface OutlineLayout {
  id: string;
  name: string;
}

export type EditOpName =
  | 'move'
  | 'remove'
  | 'duplicate'
  | 'add'
  | 'setText'
  | 'setNotes'
  | 'setLayout'
  | 'rename'
  | 'indent'
  | 'insertRows'
  | 'removeRows'
  | 'insertColumns'
  | 'removeColumns'
  | 'setColumnWidth';

export interface DocumentOutline {
  kind: DocumentKind;
  parts: OutlinePart[];
  /** The looks a part can take: a deck's slide layouts, a document's paragraph styles. */
  layouts: OutlineLayout[];
  /** The operations this type takes. */
  supports: EditOpName[];
}

export type EditOp =
  /** Puts the part at `to`, counted from 0 in the list as it will be. */
  | { op: 'move'; part: string; to: number }
  | { op: 'remove'; part: string }
  | { op: 'duplicate'; part: string }
  /**
   * A new part after `after` (first when null), in `layout` or else its
   * neighbour's; `text` is what it says, where a new part is its words
   * (a paragraph).
   */
  | { op: 'add'; after: string | null; layout?: string | null; text?: string }
  | { op: 'setText'; part: string; field: string; text: string }
  | { op: 'setNotes'; part: string; text: string }
  | { op: 'setLayout'; part: string; layout: string }
  | { op: 'rename'; part: string; name: string }
  /** One step further in, or back out. */
  | { op: 'indent'; part: string; by: 1 | -1 }
  /**
   * `count` empty rows or columns put in before the one numbered `at`,
   * or `count` taken out from `at` on. Both count from 1: A is column 1.
   */
  | { op: 'insertRows' | 'removeRows'; part: string; at: number; count: number }
  | { op: 'insertColumns' | 'removeColumns'; part: string; at: number; count: number }
  /** A column, counted from 1, drawn `width` pixels wide. */
  | { op: 'setColumnWidth'; part: string; column: number; width: number };

export type EditErrorCode =
  /** The bytes are not a file of this type, or one this editor cannot take apart. */
  | 'UNREADABLE'
  /** An operation names a part, field or layout the file does not have. */
  | 'NO_SUCH_TARGET'
  /** The type does not take this operation, or not on this part. */
  | 'UNSUPPORTED'
  /** The operation is malformed or would leave the file broken (removing the last slide). */
  | 'INVALID';

export class EditError extends Error {
  constructor(
    readonly code: EditErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'EditError';
  }
}

export interface AppliedEdit {
  bytes: Uint8Array;
  outline: DocumentOutline;
  /** What was done, in a few words that never quote the file ("Moved slide 3 to 1"). */
  summary: string;
  /**
   * Where each part of the file as it was is now: its id after the edit,
   * or null when it was removed. A part whose id did not change is left
   * out. What is pinned to a part (a comment), and a change made on
   * screen while this one was being saved, follow this.
   */
  moved: Record<string, string | null>;
}

export interface DocumentEditor {
  kind: DocumentKind;
  /** Lowercase extensions without the dot. */
  extensions: string[];
  read(bytes: Uint8Array): Promise<DocumentOutline>;
  /**
   * All the operations or none. Each names parts by the ids `read` gave
   * for these bytes, whatever the operations before it did to them.
   */
  apply(bytes: Uint8Array, ops: EditOp[]): Promise<AppliedEdit>;
}

/** How many operations one edit may carry. */
export const MAX_OPS = 2500;
/** How long one field's text may be. */
export const MAX_FIELD_CHARS = 20_000;
