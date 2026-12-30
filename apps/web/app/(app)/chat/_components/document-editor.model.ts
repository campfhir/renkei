/**
 * The document editor's state (document-editor.tsx): a file open as its
 * parts — a deck's slides, a document's paragraphs, a workbook's sheets —
 * with what the person has typed and not yet saved, the changes waiting
 * to go to the server, the file's versions, and an earlier version being
 * looked at.
 *
 * A change is an operation on the file (@renkei/document-edit). One
 * request is out at a time: changes made while it is out wait and go
 * together in the next, each against the version the last one answered
 * with. What is typed in a field is kept here until the field is left,
 * and then becomes an operation only if it differs from the file.
 *
 * The component fetches, sends and draws; what a press sends, what a
 * refusal leaves on screen, where a dragged slide lands and what may be
 * pressed at all is decided here and tested in the model test beside it.
 */

import {
  SOURCE_NAME,
  type ArtifactSourceView,
  type OriginalVersionView,
} from '@/lib/chat/artifact-source';
import {
  parseCell,
  type DocumentOutline,
  type EditOp,
  type EditOpName,
  type OutlineChart,
  type OutlinePart,
} from '@renkei/document-edit/pure';
import { parseChartSpec, type ChartSpec } from '@renkei/ui/pure';

export interface VersionRow {
  version: number;
  summary: string;
  authorName: string | null;
  authorKind: 'person' | 'model';
  sizeBytes: number;
  createdAt: string;
  current: boolean;
}

/** A comment as the server lists it (lib/chat/artifact-comments.ts). */
export interface CommentRow {
  id: string;
  /** The part it is pinned to; null for the file as a whole. */
  partId: string | null;
  anchor: string;
  body: string;
  authorName: string | null;
  mine: boolean;
  resolved: boolean;
  createdAt: string;
}

/** Where a comment on the file as a whole is kept: no part has this id. */
export const FILE_THREAD = '~file';

export interface EditorState {
  /** `loading` until the first outline answers; `failed` when it will not open. */
  status: 'loading' | 'ready' | 'failed';
  error: string | null;
  filename: string;
  canEdit: boolean;
  /** Where the file was copied from, and the version last saved back there; null for a file of here. */
  source: ArtifactSourceView | null;
  /** True while the file is on its way back to where it came from, or the original on its way here. */
  savingBack: boolean;
  /** True when a save was refused because someone changed the original: the owner chooses. */
  conflict: boolean;
  /** The original's versions, for a file that lives in SharePoint or OneDrive; null until asked for. */
  originals: OriginalVersionView[] | null;
  /** The version the outline is of. */
  version: number;
  outline: DocumentOutline | null;
  /** Text typed and not yet handed over, by `part/field` (`part/~notes` for notes). */
  drafts: Readonly<Record<string, string>>;
  /** Changes waiting for the request that is out to come back. */
  queue: readonly EditOp[];
  /** The changes the request that is out carries; null when none is. */
  sending: readonly EditOp[] | null;
  /** Why the last change did not happen. */
  notice: string | null;
  /** True when the file moved on under the editor: it must be read again. */
  stale: boolean;
  /** The part being dragged and the one it is over. */
  drag: { part: string; over: string | null } | null;
  versions: VersionRow[] | null;
  /** An earlier version being looked at; null for the file as it is. */
  viewing: number | null;
  /** That version's outline, once it has been read. */
  viewOutline: DocumentOutline | null;
  restoring: boolean;
  /** The sheet chosen in a workbook, which shows one at a time. */
  open: string | null;
  /** The cell the caret is in: it shows what it holds, a formula as its formula. */
  editing: { part: string; field: string } | null;
  /** A sheet's name being typed on its tab. */
  renaming: { part: string; name: string } | null;
  comments: CommentRow[] | null;
  /** The part whose comments are open (`FILE_THREAD` for the file's own); null when none is. */
  thread: string | null;
  /** A comment being written, by the thread it is for. */
  commentDrafts: Readonly<Record<string, string>>;
  /** The changes made since the file was opened, oldest first: the version each was made to, and what it was. */
  done: readonly { from: number; ops: readonly EditOp[] }[];
  /** The changes undone, the next to make again last; a new change empties it. */
  undone: readonly (readonly EditOp[])[];
  /**
   * Widths a person gave columns of a file that keeps none (a CSV), by
   * part and then by the column's place: theirs while the editor is open.
   */
  widths: Readonly<Record<string, Readonly<Record<number, number>>>>;
  /** True while the file is on its way back a step. */
  undoing: boolean;
  /** True while the request that is out makes an undone change again. */
  redoing: boolean;
}

export interface Loaded {
  version: number;
  outline: DocumentOutline;
  filename: string;
  canEdit: boolean;
  source?: ArtifactSourceView | null;
}

export type EditorAction =
  | { type: 'loaded'; file: Loaded }
  | { type: 'loadFailed'; error: string }
  | { type: 'typed'; part: string; field: string; text: string }
  /** The field was left: what was typed becomes a change, if it is one. */
  | { type: 'committed'; part: string; field: string }
  | { type: 'moved'; part: string; by: -1 | 1 }
  | { type: 'removed'; part: string }
  | { type: 'duplicated'; part: string }
  | { type: 'added'; after: string | null }
  | { type: 'layoutChosen'; part: string; layout: string }
  | { type: 'renamed'; part: string; name: string }
  | { type: 'dragStarted'; part: string }
  | { type: 'draggedOver'; part: string | null }
  | { type: 'dropped' }
  | { type: 'dragEnded' }
  /** The waiting changes went out. */
  | { type: 'sent' }
  /**
   * `moved` says where each part whose id changed went (null: it is
   * gone), for what was typed and what waits while the request was out.
   */
  | {
      type: 'saved';
      version: number;
      outline: DocumentOutline;
      moved?: Record<string, string | null>;
    }
  | { type: 'partOpened'; part: string }
  /** The caret went into a cell. */
  | { type: 'cellEntered'; part: string; field: string }
  /** A sheet's tab was pressed: it opens, or, already open, its name is edited. */
  | { type: 'tabPressed'; part: string }
  | { type: 'renameStarted'; part: string }
  | { type: 'renameTyped'; name: string }
  /** The name was left or Enter pressed: it is the sheet's, if it is a new one. */
  | { type: 'renameDone' }
  | { type: 'renameCancelled' }
  | { type: 'indented'; part: string; by: -1 | 1 }
  | { type: 'saveFailed'; error: string; stale: boolean }
  | { type: 'noticeDismissed' }
  /** Save back was pressed: the file as it is now goes over its original. */
  | { type: 'saveBackStarted' }
  /** The original changed since this copy last matched it; nothing was written. */
  | { type: 'saveBackConflicted' }
  /** Write over the original all the same. */
  | { type: 'overwriteChosen' }
  /** Take the original as it is now instead; the file is read again when it arrives. */
  | { type: 'originalChosen' }
  | { type: 'conflictDismissed' }
  | { type: 'originalsLoaded'; versions: OriginalVersionView[] }
  | { type: 'savedBack'; version: number }
  | { type: 'saveBackFailed'; error: string }
  | { type: 'versionsLoaded'; versions: VersionRow[] }
  | { type: 'versionChosen'; version: number }
  /** The earlier version asked for has been read. */
  | { type: 'versionOpened'; version: number; outline: DocumentOutline }
  | { type: 'commentsLoaded'; comments: CommentRow[] }
  /** Changes to a sheet made at once: a paste, cells emptied, rows or columns put in or taken out. */
  | { type: 'changed'; ops: readonly EditOp[] }
  /** A column, by its place from 0, was dragged to a width in pixels. */
  | { type: 'columnSized'; part: string; column: number; width: number }
  /** Something asked for is not done, and why. */
  | { type: 'refused'; why: string }
  /** Undo was pressed, and the request to step back went out. */
  | { type: 'undoStarted' }
  | { type: 'undid'; version: number; outline: DocumentOutline }
  | { type: 'undoFailed'; error: string }
  /** Redo was pressed: the last change undone waits to go out again. */
  | { type: 'redone' }
  | { type: 'threadToggled'; thread: string }
  /** Escape, or a press outside the open thread. */
  | { type: 'threadClosed' }
  | { type: 'commentTyped'; thread: string; text: string }
  /** The comment went out: its box empties. */
  | { type: 'commentSent'; thread: string }
  /** It was refused: the words go back in the box, with why. */
  | { type: 'commentFailed'; thread: string; text: string; error: string }
  | { type: 'restoreSent' }
  | { type: 'restoreFailed'; error: string };

export const NOTES_FIELD = '~notes';

export function initEditor(filename: string): EditorState {
  return {
    status: 'loading',
    error: null,
    filename,
    canEdit: false,
    source: null,
    savingBack: false,
    conflict: false,
    originals: null,
    version: 1,
    outline: null,
    drafts: {},
    queue: [],
    sending: null,
    notice: null,
    stale: false,
    drag: null,
    versions: null,
    viewing: null,
    viewOutline: null,
    restoring: false,
    open: null,
    editing: null,
    renaming: null,
    comments: null,
    thread: null,
    commentDrafts: {},
    widths: {},
    done: [],
    undone: [],
    undoing: false,
    redoing: false,
  };
}

const draftKey = (part: string, field: string) => `${part}/${field}`;

/** The outline on screen: the earlier version's while one is looked at, else the file's. */
export function shownOutline(state: EditorState): DocumentOutline | null {
  return state.viewing !== null ? state.viewOutline : state.outline;
}

function partOf(state: EditorState, id: string): OutlinePart | null {
  return shownOutline(state)?.parts.find((part) => part.id === id) ?? null;
}

/** The text the file has in a field, or null when it has no such field. */
function storedText(state: EditorState, part: string, field: string): string | null {
  const found = partOf(state, part);
  if (!found) return null;
  if (field === NOTES_FIELD) return found.notes;
  if (found.grid) {
    // A sheet's fields are its cells; one past the listed grid is empty.
    const at = parseCell(field);
    if (!at) return null;
    return found.grid.rows[at.row - found.grid.firstRow]?.[at.column] ?? '';
  }
  return found.fields.find((candidate) => candidate.id === field)?.text ?? null;
}

/** Whether the file may be changed right now: by its owner, as it is, read and not out of date. */
export function editable(state: EditorState): boolean {
  return state.status === 'ready' && state.canEdit && state.viewing === null && !state.stale;
}

export function supports(state: EditorState, op: EditOpName): boolean {
  return editable(state) && (state.outline?.supports.includes(op) ?? false);
}

function queued(state: EditorState, op: EditOp): EditorState {
  // A new change is the end of what could be made again.
  return { ...state, queue: [...state.queue, op], notice: null, undone: [] };
}

const idle = (state: EditorState): boolean =>
  editable(state) && !saving(state) && !state.undoing && !state.savingBack && !state.conflict;

/**
 * Whether the last change can be taken back now. Not while text typed in
 * a field has yet to be handed over: there the browser's own undo, of
 * the typing, is what the keys mean.
 */
export function canUndo(state: EditorState): boolean {
  return idle(state) && state.done.length > 0 && Object.keys(state.drafts).length === 0;
}

export function canRedo(state: EditorState): boolean {
  return idle(state) && state.undone.length > 0 && Object.keys(state.drafts).length === 0;
}

/** The version an undo goes back to; null when there is nothing to undo now. */
export function undoRequest(state: EditorState): { version: number } | null {
  return canUndo(state) ? { version: state.done[state.done.length - 1].from } : null;
}

/**
 * The parts in the order the person sees them: the file's, with the
 * moves and removals that are waiting or out already made, so a drop
 * lands at once instead of when the server answers.
 */
export function shownParts(state: EditorState): OutlinePart[] {
  let parts = [...(shownOutline(state)?.parts ?? [])];
  if (state.viewing !== null) return parts;
  for (const op of [...(state.sending ?? []), ...state.queue]) {
    if (op.op === 'move') {
      const index = parts.findIndex((part) => part.id === op.part);
      if (index === -1) continue;
      const [moved] = parts.splice(index, 1);
      parts.splice(Math.min(op.to, parts.length), 0, moved);
    } else if (op.op === 'remove') {
      parts = parts.filter((part) => part.id !== op.part);
    }
  }
  return parts;
}

/** What a field shows: what was typed, else what the file has. */
export function fieldText(state: EditorState, part: string, field: string): string {
  return state.drafts[draftKey(part, field)] ?? storedText(state, part, field) ?? '';
}

/**
 * What a sheet's cell shows: what is being typed in it; with the caret
 * in it, what it holds, so a formula can be read and changed; otherwise
 * what it comes to — the formula's result, the number under its format.
 */
export function cellText(state: EditorState, part: string, field: string): string {
  const typed = state.drafts[draftKey(part, field)];
  if (typed !== undefined) return typed;
  const held = storedText(state, part, field) ?? '';
  if (state.editing?.part === part && state.editing.field === field) return held;
  const grid = partOf(state, part)?.grid;
  const at = parseCell(field);
  if (!grid || !at) return held;
  return grid.values?.[at.row - grid.firstRow]?.[at.column] ?? held;
}

/** Whether a cell shows the answer of a formula, not what was typed into it. */
export function isResult(state: EditorState, part: string, field: string): boolean {
  const held = storedText(state, part, field) ?? '';
  return held.startsWith('=') && cellText(state, part, field) !== held;
}

/**
 * A sheet's chart as a request the chart view draws, or null for one it
 * does not: a kind that is not drawn, or more marks than the view takes.
 * A pie is its first series, which is all a pie shows.
 */
export function chartSpecOf(chart: OutlineChart): ChartSpec | null {
  if (chart.kind === null) return null;
  const drawn = chart.kind === 'donut' ? chart.series.slice(0, 1) : chart.series;
  // Two series of one name are told apart, as a table's columns must be.
  const names: string[] = [];
  for (const series of drawn) {
    let name = series.name;
    for (let copy = 2; names.includes(name) || name === CATEGORY; copy += 1) {
      name = `${series.name} (${copy})`;
    }
    names.push(name);
  }
  const parsed = parseChartSpec({
    kind: chart.kind,
    title: chart.title,
    columns: [CATEGORY, ...names],
    rows: chart.categories.map((category, index) => [
      category,
      ...drawn.map((series) => series.values[index] ?? null),
    ]),
    x: CATEGORY,
    series: names,
  });
  return parsed.ok ? parsed.spec : null;
}

const CATEGORY = 'Category';

/**
 * The grid's measures, in rem: every column is as wide and every row as
 * tall as the next, so where a cell sits is its number times these, and
 * a chart is set on its cells without measuring the page.
 */
export const GRID = { column: 7, row: 2, header: 2, gutter: 2.5 } as const;

/** A column's width in pixels: what it is when the file gives none, and how far a drag takes it. */
export const COLUMN_PX = { usual: GRID.column * 16, least: 32, most: 640 } as const;

/** How wide each listed column of a sheet is drawn, in pixels. */
export function columnWidths(state: EditorState, part: OutlinePart): number[] {
  const given = state.widths[part.id];
  return (part.grid?.columns ?? []).map(
    (_, index) => given?.[index] ?? part.grid?.widths?.[index] ?? COLUMN_PX.usual
  );
}

export interface PlacedChart {
  chart: OutlineChart;
  /** Where it sits over the grid and how large, in rem. */
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (value: number, least: number, most: number): number =>
  Math.min(Math.max(value, least), most);

/**
 * A sheet's charts where the sheet has them: each over the cells it is
 * anchored to, as large as the cells it covers within what reads well
 * here. One pinned to no cell, or to cells past the grid's edge, goes
 * under the grid instead.
 */
export function chartPlaces(
  part: OutlinePart,
  widths: readonly number[] = []
): {
  placed: PlacedChart[];
  below: OutlineChart[];
  /** How far the placed charts reach, in rem: the sheet is at least this large, so none is cut off. */
  reach: { width: number; height: number };
} {
  const placed: PlacedChart[] = [];
  const below: OutlineChart[] = [];
  /** How far in a column starts, in rem, past the columns before it. */
  const leftOf = (column: number): number => {
    let rem = GRID.gutter;
    for (let index = 0; index < column; index += 1) {
      rem += (widths[index] ?? COLUMN_PX.usual) / 16;
    }
    return rem;
  };
  for (const chart of part.charts ?? []) {
    const at = chart.at;
    const row = at ? at.row - (part.grid?.firstRow ?? 1) : -1;
    if (!at || !part.grid || row < 0 || row >= part.grid.rows.length) below.push(chart);
    else if (at.column < 0 || at.column >= part.grid.columns.length) below.push(chart);
    else {
      placed.push({
        chart,
        left: leftOf(at.column),
        top: GRID.header + row * GRID.row,
        width: clamp(at.columns * GRID.column, 18, 40),
        // A chart that is only named needs a line, not its whole place.
        height: chart.kind === null ? GRID.row : clamp(at.rows * GRID.row, 14, 28),
      });
    }
  }
  const reach = {
    width: Math.max(0, ...placed.map((place) => place.left + place.width)),
    height: Math.max(0, ...placed.map((place) => place.top + place.height)),
  };
  return { placed, below, reach };
}

/** A part can be removed while it is not the only one. */
export function canRemove(state: EditorState): boolean {
  return supports(state, 'remove') && shownParts(state).length > 1;
}

export function canMove(state: EditorState, part: string, by: -1 | 1): boolean {
  if (!supports(state, 'move')) return false;
  const parts = shownParts(state);
  const to = parts.findIndex((candidate) => candidate.id === part) + by;
  return to >= 0 && to < parts.length && parts.some((candidate) => candidate.id === part);
}

export function saving(state: EditorState): boolean {
  return state.sending !== null || state.queue.length > 0;
}

/**
 * Whether the file can go back over its original now: it was copied from
 * somewhere, it is the owner looking at it as it is, every change has
 * landed, and this version is not the one already there.
 */
export function canSaveBack(state: EditorState): boolean {
  return (
    state.source !== null &&
    editable(state) &&
    !saving(state) &&
    !state.savingBack &&
    !state.conflict &&
    state.source.savedVersion !== state.version
  );
}

/** Whether a file that lives elsewhere holds changes not yet saved there. */
export function unsavedBack(state: EditorState): boolean {
  return state.source !== null && (saving(state) || state.source.savedVersion !== state.version);
}

/**
 * Whether an earlier version of the original can be brought back now: by
 * the owner, with nothing unsaved that it would throw away.
 */
export function canRestoreOriginal(state: EditorState): boolean {
  return editable(state) && !state.savingBack && !state.conflict && !unsavedBack(state);
}

/** What the choice says when the original changed; null when there is none to make. */
export function conflictText(state: EditorState): string | null {
  if (!state.conflict || !state.source) return null;
  return `Someone changed this file in ${SOURCE_NAME[state.source.connector]} while you were editing it.`;
}

/** What the save-back press reads: where it goes, and whether this version is already there. */
export function saveBackLabel(state: EditorState): string | null {
  if (!state.source || !state.canEdit) return null;
  const place = SOURCE_NAME[state.source.connector];
  if (state.savingBack) return `Saving to ${place}…`;
  return state.source.savedVersion === state.version ? `Saved to ${place}` : `Save to ${place}`;
}

/** The request to send now, or null: nothing waits, or one is still out. */
export function nextRequest(state: EditorState): { baseVersion: number; ops: EditOp[] } | null {
  if (state.sending !== null || state.queue.length === 0 || state.stale) return null;
  return { baseVersion: state.version, ops: [...state.queue] };
}

/** The line under the title: what the file is doing or which version it is at. */
export function statusLine(state: EditorState): string {
  if (state.status === 'loading') return 'Opening…';
  // A file that lives elsewhere has that place's versions, not numbers of ours.
  if (state.source) return unsavedBack(state) ? 'Not saved yet' : 'Versions';
  if (state.viewing !== null) return `Version ${state.viewing}`;
  if (saving(state)) return 'Saving…';
  return `Version ${state.version}`;
}

function moveTo(state: EditorState, part: string, to: number): EditorState {
  const parts = shownParts(state);
  const from = parts.findIndex((candidate) => candidate.id === part);
  if (from === -1 || to === from || to < 0 || to >= parts.length) return state;
  return queued(state, { op: 'move', part, to });
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'loaded':
      return {
        ...initEditor(action.file.filename),
        status: 'ready',
        canEdit: action.file.canEdit,
        source: action.file.source ?? null,
        version: action.file.version,
        outline: action.file.outline,
        versions: state.versions,
        open: state.open,
        renaming: null,
        comments: state.comments,
        thread: state.thread,
        commentDrafts: state.commentDrafts,
      };
    case 'loadFailed':
      return { ...state, status: 'failed', error: action.error };
    case 'typed':
      if (!editable(state)) return state;
      return {
        ...state,
        drafts: { ...state.drafts, [draftKey(action.part, action.field)]: action.text },
      };
    case 'cellEntered':
      return { ...state, editing: { part: action.part, field: action.field } };
    case 'committed': {
      // The caret has left the field, whatever became of what was typed.
      if (state.editing?.part === action.part && state.editing.field === action.field) {
        return editorReducer({ ...state, editing: null }, action);
      }
      const key = draftKey(action.part, action.field);
      const typed = state.drafts[key];
      if (typed === undefined) return state;
      // Typed and put back as it was is no change.
      if (typed === storedText(state, action.part, action.field)) {
        const { [key]: _same, ...drafts } = state.drafts;
        return { ...state, drafts };
      }
      // The draft stays until the server answers, so the field does not
      // flash back to the old words while the change is out.
      return queued(
        state,
        action.field === NOTES_FIELD
          ? { op: 'setNotes', part: action.part, text: typed }
          : { op: 'setText', part: action.part, field: action.field, text: typed }
      );
    }
    case 'moved': {
      if (!canMove(state, action.part, action.by)) return state;
      const from = shownParts(state).findIndex((part) => part.id === action.part);
      return moveTo(state, action.part, from + action.by);
    }
    case 'removed':
      return canRemove(state) && partOf(state, action.part)
        ? queued(state, { op: 'remove', part: action.part })
        : state;
    case 'duplicated':
      return supports(state, 'duplicate')
        ? queued(state, { op: 'duplicate', part: action.part })
        : state;
    case 'added':
      return supports(state, 'add') ? queued(state, { op: 'add', after: action.after }) : state;
    case 'layoutChosen':
      return supports(state, 'setLayout') && layoutOf(state, action.part) !== action.layout
        ? queued(state, { op: 'setLayout', part: action.part, layout: action.layout })
        : state;
    case 'renamed': {
      const name = action.name.trim();
      return supports(state, 'rename') && name !== '' && partOf(state, action.part)?.label !== name
        ? queued(state, { op: 'rename', part: action.part, name })
        : state;
    }
    case 'dragStarted':
      return supports(state, 'move')
        ? { ...state, drag: { part: action.part, over: null } }
        : state;
    case 'draggedOver':
      return state.drag ? { ...state, drag: { ...state.drag, over: action.part } } : state;
    case 'dropped': {
      if (!state.drag) return state;
      const { part, over } = state.drag;
      const cleared = { ...state, drag: null };
      if (!over || over === part) return cleared;
      // A dragged part takes the place of the one it is dropped on.
      return moveTo(
        cleared,
        part,
        shownParts(state).findIndex((candidate) => candidate.id === over)
      );
    }
    case 'dragEnded':
      return state.drag ? { ...state, drag: null } : state;
    case 'sent':
      return nextRequest(state) ? { ...state, sending: state.queue, queue: [] } : state;
    case 'saved': {
      const moved = action.moved ?? {};
      const now = (part: string): string | null => (part in moved ? moved[part] : part);
      // What waits names parts as they were; it follows them, and a change
      // to a part that is gone is dropped.
      const queue: EditOp[] = [];
      for (const op of state.queue) {
        if (op.op === 'add') {
          queue.push({ ...op, after: op.after === null ? null : now(op.after) });
          continue;
        }
        const part = now(op.part);
        if (part !== null) queue.push({ ...op, part });
      }
      const next = {
        ...state,
        version: action.version,
        outline: action.outline,
        sending: null,
        queue,
        // One request is one step to take back, whatever it carried.
        done: [...state.done, { from: state.version, ops: state.sending ?? [] }],
        redoing: false,
      };
      // A draft the file now agrees with has been saved; one typed since stays.
      const drafts: Record<string, string> = {};
      for (const [key, text] of Object.entries(state.drafts)) {
        const slash = key.indexOf('/');
        const part = now(key.slice(0, slash));
        if (part === null) continue;
        const stored = storedText(next, part, key.slice(slash + 1));
        if (stored !== null && stored !== text) drafts[draftKey(part, key.slice(slash + 1))] = text;
      }
      return {
        ...next,
        drafts,
        open: state.open === null ? null : now(state.open),
        renaming: state.renaming && now(state.renaming.part) === null ? null : state.renaming,
        // A comment follows its part; one whose part is gone is the file's.
        comments:
          state.comments?.map((comment) =>
            comment.partId === null ? comment : { ...comment, partId: now(comment.partId) }
          ) ?? null,
        thread:
          state.thread === null || state.thread === FILE_THREAD
            ? state.thread
            : (now(state.thread) ?? FILE_THREAD),
        // The version list is of the file as it was.
        versions: null,
      };
    }
    case 'saveFailed':
      // What was asked did not happen, nor will what waited behind it:
      // the screen goes back to the file, and says why.
      return {
        ...state,
        sending: null,
        queue: [],
        drafts: {},
        notice: action.error,
        stale: action.stale,
        // A change that would not be made again leaves nothing behind it to make.
        undone: state.redoing ? [] : state.undone,
        redoing: false,
      };
    case 'noticeDismissed':
      return { ...state, notice: null };
    case 'saveBackStarted':
      return canSaveBack(state) ? { ...state, savingBack: true, notice: null } : state;
    case 'saveBackConflicted':
      return { ...state, savingBack: false, conflict: true };
    case 'overwriteChosen':
    case 'originalChosen':
      return state.conflict && !state.savingBack
        ? { ...state, savingBack: true, notice: null }
        : state;
    case 'conflictDismissed':
      return state.savingBack ? state : { ...state, conflict: false };
    case 'originalsLoaded':
      return { ...state, originals: action.versions };
    case 'savedBack':
      // Saved, the file here is in step with the original and numbered from there.
      return {
        ...state,
        savingBack: false,
        conflict: false,
        version: action.version,
        originals: null,
        source: state.source ? { ...state.source, savedVersion: action.version } : null,
        // The steps back were versions kept here, which saving let go.
        done: [],
        undone: [],
      };
    case 'saveBackFailed':
      return { ...state, savingBack: false, conflict: false, notice: action.error };
    case 'versionsLoaded':
      return { ...state, versions: action.versions };
    case 'versionChosen': {
      const row = state.versions?.find((candidate) => candidate.version === action.version);
      if (!row) return state;
      return {
        ...state,
        viewing: row.current ? null : row.version,
        viewOutline: null,
        notice: null,
      };
    }
    case 'versionOpened':
      return state.viewing === action.version ? { ...state, viewOutline: action.outline } : state;
    case 'partOpened':
      return partOf(state, action.part) ? { ...state, open: action.part, renaming: null } : state;
    case 'tabPressed': {
      const part = partOf(state, action.part);
      if (!part) return state;
      if (openPart(state)?.id !== part.id) return { ...state, open: part.id, renaming: null };
      return supports(state, 'rename')
        ? { ...state, renaming: { part: part.id, name: part.label } }
        : state;
    }
    case 'renameStarted': {
      const part = partOf(state, action.part);
      return part && supports(state, 'rename')
        ? { ...state, open: part.id, renaming: { part: part.id, name: part.label } }
        : state;
    }
    case 'renameTyped':
      return state.renaming
        ? { ...state, renaming: { ...state.renaming, name: action.name } }
        : state;
    case 'renameDone': {
      if (!state.renaming) return state;
      const { part, name } = state.renaming;
      return editorReducer({ ...state, renaming: null }, { type: 'renamed', part, name });
    }
    case 'renameCancelled':
      return state.renaming ? { ...state, renaming: null } : state;
    case 'indented': {
      const level = (partOf(state, action.part)?.indent ?? 0) + pendingIndent(state, action.part);
      const next = level + action.by;
      return supports(state, 'indent') && next >= 0 && next <= MAX_INDENT
        ? queued(state, { op: 'indent', part: action.part, by: action.by })
        : state;
    }
    case 'commentsLoaded':
      return { ...state, comments: action.comments };
    case 'threadToggled':
      return { ...state, thread: state.thread === action.thread ? null : action.thread };
    case 'threadClosed':
      return state.thread === null ? state : { ...state, thread: null };
    case 'commentTyped':
      return {
        ...state,
        commentDrafts: { ...state.commentDrafts, [action.thread]: action.text },
      };
    case 'commentSent': {
      const { [action.thread]: _sent, ...commentDrafts } = state.commentDrafts;
      return { ...state, commentDrafts, notice: null };
    }
    case 'commentFailed':
      return {
        ...state,
        // Unless more was typed meanwhile, what was refused is back in the box.
        commentDrafts: {
          ...state.commentDrafts,
          [action.thread]: state.commentDrafts[action.thread] ?? action.text,
        },
        notice: action.error,
      };
    case 'changed': {
      if (action.ops.length === 0 || !action.ops.every((op) => supports(state, op.op))) {
        return state;
      }
      return { ...state, queue: [...state.queue, ...action.ops], notice: null, undone: [] };
    }
    case 'columnSized': {
      const part = partOf(state, action.part);
      if (!part?.grid || !editable(state)) return state;
      const width = Math.round(Math.min(Math.max(action.width, COLUMN_PX.least), COLUMN_PX.most));
      if (!supports(state, 'setColumnWidth')) {
        return {
          ...state,
          widths: {
            ...state.widths,
            [part.id]: { ...state.widths[part.id], [action.column]: width },
          },
        };
      }
      // Shown at once at its new width; the file's answer then says the same.
      const widths = part.grid.columns.map((_, index) =>
        index === action.column ? width : (part.grid?.widths?.[index] ?? null)
      );
      const outline = state.outline && {
        ...state.outline,
        parts: state.outline.parts.map((candidate) =>
          candidate.id === part.id && candidate.grid
            ? { ...candidate, grid: { ...candidate.grid, widths } }
            : candidate
        ),
      };
      return queued(
        { ...state, outline },
        { op: 'setColumnWidth', part: part.id, column: action.column + 1, width }
      );
    }
    case 'refused':
      return { ...state, notice: action.why };
    case 'undoStarted':
      return canUndo(state) ? { ...state, undoing: true, notice: null } : state;
    case 'undid': {
      const last = state.done[state.done.length - 1];
      if (!state.undoing || !last) return state;
      return {
        ...state,
        undoing: false,
        version: action.version,
        outline: action.outline,
        done: state.done.slice(0, -1),
        undone: [...state.undone, last.ops],
        editing: null,
        renaming: null,
        versions: null,
      };
    }
    case 'undoFailed':
      // The file is not where the steps thought it was: they are let go.
      return { ...state, undoing: false, done: [], undone: [], notice: action.error };
    case 'redone': {
      if (!canRedo(state)) return state;
      return {
        ...state,
        queue: [...state.undone[state.undone.length - 1]],
        undone: state.undone.slice(0, -1),
        redoing: true,
        notice: null,
      };
    }
    case 'restoreSent':
      return state.viewing !== null && state.canEdit ? { ...state, restoring: true } : state;
    case 'restoreFailed':
      return { ...state, restoring: false, notice: action.error };
  }
}

function layoutOf(state: EditorState, id: string): string | null {
  const part = partOf(state, id);
  return part ? shownLayout(state, part) : null;
}

/** How far in a block can be set. */
export const MAX_INDENT = 8;

/** The steps in or out that are waiting or out for a part, not yet in the file. */
function pendingIndent(state: EditorState, part: string): number {
  let steps = 0;
  for (const op of [...(state.sending ?? []), ...state.queue]) {
    if (op.op === 'indent' && op.part === part) steps += op.by;
  }
  return steps;
}

/** How far in a block is drawn: the file's, with the steps on their way. */
export function shownIndent(state: EditorState, part: OutlinePart): number {
  if (state.viewing !== null) return part.indent ?? 0;
  return Math.max(0, Math.min(MAX_INDENT, (part.indent ?? 0) + pendingIndent(state, part.id)));
}

/** The kind of block a part is drawn as: the file's, or the one chosen and on its way. */
export function shownLayout(state: EditorState, part: OutlinePart): string | null {
  if (state.viewing !== null) return part.layout;
  let layout = part.layout;
  for (const op of [...(state.sending ?? []), ...state.queue]) {
    if (op.op === 'setLayout' && op.part === part.id) layout = op.layout;
  }
  return layout;
}

/**
 * The number a numbered block shows: its place among the numbered
 * blocks before it at its level, a run that anything shallower or of
 * another kind at that level ends. Null for a block that is not numbered.
 */
export function listNumber(state: EditorState, id: string): number | null {
  const parts = shownParts(state);
  const at = parts.findIndex((part) => part.id === id);
  if (at === -1 || shownLayout(state, parts[at]) !== 'numbered') return null;
  const level = shownIndent(state, parts[at]);
  let number = 1;
  for (let index = at - 1; index >= 0; index -= 1) {
    const depth = shownIndent(state, parts[index]);
    if (depth > level) continue;
    if (depth < level || shownLayout(state, parts[index]) !== 'numbered') break;
    number += 1;
  }
  return number;
}

/** The sheet on screen: the one chosen while the file still has it, else the first. */
export function openPart(state: EditorState): OutlinePart | null {
  const parts = shownParts(state);
  return parts.find((part) => part.id === state.open) ?? parts[0] ?? null;
}

/** Whether the earlier version on screen can be brought back. */
export function canRestore(state: EditorState): boolean {
  return state.viewing !== null && state.canEdit && !state.restoring && !saving(state);
}

/** How a version's line reads: who made it, the model named as theirs. */
export function versionAuthor(row: VersionRow): string {
  const who = row.authorName ?? 'You';
  return row.authorKind === 'model' ? `Assistant, for ${who === 'You' ? 'you' : who}` : who;
}

/** Comments are made on the file as it is, by anyone who has it open. */
export function canComment(state: EditorState): boolean {
  return state.status === 'ready' && state.viewing === null;
}

/**
 * A thread's comments, oldest first. The file's own thread also holds
 * the comments whose part is no longer in the file.
 */
/** What the open thread is about, in the words its comments are filed under; null with none open. */
export function threadName(state: EditorState): string | null {
  if (state.thread === null) return null;
  const outline = state.outline;
  const index = outline?.parts.findIndex((part) => part.id === state.thread) ?? -1;
  if (!outline || index === -1) return 'the file';
  if (outline.kind === 'slides') return `slide ${index + 1}`;
  if (outline.kind === 'document') return `paragraph ${index + 1}`;
  return outline.parts[index].label;
}

export function commentsOn(state: EditorState, thread: string): CommentRow[] {
  const comments = state.comments ?? [];
  if (thread !== FILE_THREAD) return comments.filter((comment) => comment.partId === thread);
  const parts = new Set(state.outline?.parts.map((part) => part.id) ?? []);
  return comments.filter((comment) => comment.partId === null || !parts.has(comment.partId));
}

/** How many of a thread's comments are still to be dealt with. */
export function openComments(state: EditorState, thread: string): number {
  return commentsOn(state, thread).filter((comment) => !comment.resolved).length;
}

/** The comment to post from a thread's box, or null while it says nothing. */
export function commentRequest(
  state: EditorState,
  thread: string,
  anchor: string
): { partId: string | null; anchor: string; body: string } | null {
  const body = (state.commentDrafts[thread] ?? '').trim();
  if (!canComment(state) || body === '') return null;
  return { partId: thread === FILE_THREAD ? null : thread, anchor, body };
}

/**
 * What is put in the chat's message box to hand the open comments to
 * the assistant, or null when there are none. Each is named by where
 * its part is now, so "Slide 3" is the third slide of the file as it is.
 */
export function askPrompt(state: EditorState, partName: (index: number) => string): string | null {
  const parts = state.outline?.parts ?? [];
  const lines: string[] = [];
  for (const comment of state.comments ?? []) {
    if (comment.resolved) continue;
    const index = parts.findIndex((part) => part.id === comment.partId);
    const where = index === -1 ? 'The file' : partName(index);
    lines.push(`- ${where}: ${comment.body.replace(/\s+/g, ' ').trim()}`);
  }
  if (lines.length === 0) return null;
  return `Please update ${state.filename} to address these comments, changing nothing else:\n${lines.join('\n')}`;
}
