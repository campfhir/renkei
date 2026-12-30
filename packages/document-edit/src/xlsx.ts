/**
 * Excel workbooks (.xlsx): the sheets in tab order. A sheet is a part
 * whose fields are its cells, addressed as Excel does (`B2`), shown as a
 * grid of what each cell holds — a formula as its formula, since that is
 * what a person edits — and beside it what each cell shows: the formula
 * worked out (xlsx-values.ts), which is also what the sheet's charts are
 * drawn from. A sheet's id is the workbook's own (`sheetId`), which a
 * move or a rename does not change.
 *
 * A cell written here keeps its style. After an edit every formula's
 * result is worked out again and kept in the file beside its formula, so
 * a reader that does not calculate shows what the sheet now comes to;
 * the workbook is marked to recalculate when Excel opens it all the
 * same. A cell that is one of a shared or array formula is left alone:
 * changing it would break the others in its range.
 */

import { isError } from './formula';
import { OfficePackage, REL, mainPart } from './package';
import { columnName, parseCell, summarize, type Done } from './pure';

export { columnName, parseCell };
import {
  EditError,
  type AppliedEdit,
  type DocumentEditor,
  type DocumentOutline,
  type EditOp,
  type OutlineChart,
  type OutlineGrid,
  type OutlinePart,
} from './types';
import { columnWidths, setColumnWidth, shiftSheet } from './xlsx-structure';
import { readValues, type WorkbookValues } from './xlsx-values';
import {
  attr,
  child,
  descendants,
  el,
  elements,
  insertAfter,
  removeAttr,
  removeChild,
  setAttr,
  textNode,
  textOf,
  type XmlElement,
} from './xml';

const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** How much of a sheet the grid lists. */
const MAX_ROWS = 200;
const MAX_COLUMNS = 26;

interface Sheet {
  id: string;
  element: XmlElement;
  name: string;
  part: string;
}

interface Book {
  pack: OfficePackage;
  workbook: string;
  root: XmlElement;
  list: XmlElement;
  sheets: Sheet[];
  strings: string[] | null;
}

async function openBook(bytes: Uint8Array): Promise<Book> {
  const pack = await OfficePackage.open(bytes);
  const workbook = await mainPart(pack, 'xl/workbook.xml');
  const root = await pack.root(workbook);
  const list = child(root, 'sheets');
  if (root.name !== 'workbook' || !list) {
    throw new EditError('UNREADABLE', 'The file is not an Excel workbook.');
  }
  const rels = await pack.relationships(workbook);
  const sheets: Sheet[] = [];
  for (const element of elements(list, 'sheet')) {
    const rel = rels.find((candidate) => candidate.id === attr(element, 'r:id'));
    const id = attr(element, 'sheetId');
    // A chart sheet or a macro sheet is a tab, but not cells to edit.
    if (!rel || !id || rel.kind !== 'worksheet' || !pack.has(rel.target)) continue;
    sheets.push({ id, element, name: attr(element, 'name') ?? '', part: rel.target });
  }
  if (sheets.length === 0) throw new EditError('UNREADABLE', 'The workbook has no sheets.');
  return { pack, workbook, root, list, sheets, strings: null };
}

async function sharedStrings(book: Book): Promise<string[]> {
  if (book.strings) return book.strings;
  const rel = await book.pack.related(book.workbook, 'sharedStrings');
  const strings: string[] = [];
  if (rel && book.pack.has(rel.target)) {
    for (const item of elements(await book.pack.root(rel.target), 'si')) {
      // Plain text is one `t`; rich text is runs of them. Phonetic hints are not the words.
      const direct = child(item, 't');
      strings.push(
        direct
          ? textOf(direct)
          : elements(item, 'r')
              .map((run) => {
                const text = child(run, 't');
                return text ? textOf(text) : '';
              })
              .join('')
      );
    }
  }
  book.strings = strings;
  return strings;
}

/** What a cell holds, as a person would type it. */
async function cellText(book: Book, cell: XmlElement): Promise<string> {
  const formula = child(cell, 'f');
  if (formula && textOf(formula) !== '') return `=${textOf(formula)}`;
  const type = attr(cell, 't');
  if (type === 'inlineStr') {
    return descendants(cell, 't')
      .map((text) => textOf(text))
      .join('');
  }
  const value = child(cell, 'v');
  const raw = value ? textOf(value) : '';
  if (type === 's') return (await sharedStrings(book))[Number(raw)] ?? '';
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  return raw;
}

async function gridOf(
  book: Book,
  sheet: Sheet,
  values: WorkbookValues,
  charts: OutlineChart[]
): Promise<OutlineGrid> {
  const root = await book.pack.root(sheet.part);
  const data = child(root, 'sheetData');
  const cells = new Map<string, string>();
  let lastRow = 0;
  let lastColumn = 0;
  let truncated = false;
  for (const row of elements(data ?? el('none'), 'row')) {
    for (const cell of elements(row, 'c')) {
      const at = parseCell(attr(cell, 'r') ?? '');
      if (!at) continue;
      const text = await cellText(book, cell);
      if (text === '') continue;
      if (at.row > MAX_ROWS || at.column >= MAX_COLUMNS) {
        truncated = true;
        continue;
      }
      cells.set(`${at.row}:${at.column}`, text);
      lastRow = Math.max(lastRow, at.row);
      lastColumn = Math.max(lastColumn, at.column + 1);
    }
  }
  // The grid reaches under the sheet's charts, which sit on its cells.
  for (const chart of charts) {
    if (!chart.at) continue;
    lastRow = Math.max(lastRow, chart.at.row + chart.at.rows - 1);
    lastColumn = Math.max(lastColumn, chart.at.column + chart.at.columns);
  }
  // Room to type past the data: a few rows and columns more, to the grid's edge.
  const rowCount = Math.min(Math.max(lastRow + 3, 8), MAX_ROWS);
  const columnCount = Math.min(Math.max(lastColumn + 2, 6), MAX_COLUMNS);
  const rows: string[][] = [];
  const results: string[][] = [];
  for (let row = 1; row <= rowCount; row += 1) {
    const line: string[] = [];
    const result: string[] = [];
    for (let column = 0; column < columnCount; column += 1) {
      const held = cells.get(`${row}:${column}`) ?? '';
      line.push(held);
      result.push(held === '' ? '' : values.shown(sheet.name, row, column + 1));
    }
    rows.push(line);
    results.push(result);
  }
  return {
    columns: Array.from({ length: columnCount }, (_, index) => columnName(index)),
    firstRow: 1,
    rows,
    values: results,
    truncated,
    widths: columnWidths(root, columnCount),
  };
}

/**
 * Keeps each formula's result beside it, as the workbook stands now. A
 * formula this cannot work out (a function it does not know, one that
 * comes back to itself) is left with no result, never a wrong one.
 */
async function storeResults(book: Book): Promise<void> {
  const values = await readValues(
    book.pack,
    book.workbook,
    book.root,
    book.sheets,
    await sharedStrings(book)
  );
  for (const sheet of book.sheets) {
    const data = child(await book.pack.root(sheet.part), 'sheetData');
    for (const row of elements(data ?? el('none'), 'row')) {
      for (const cell of elements(row, 'c')) {
        const formula = child(cell, 'f');
        const at = parseCell(attr(cell, 'r') ?? '');
        if (!formula || !at) continue;
        const { value } = values.value(sheet.name, at.row, at.column + 1);
        cell.children = cell.children.filter((node) => node === formula);
        removeAttr(cell, 't');
        const unknown = isError(value) && ['#NAME?', '#CIRC!'].includes(value.message);
        if (value === null || unknown) continue;
        if (typeof value === 'string') setAttr(cell, 't', 'str');
        else if (typeof value === 'boolean') setAttr(cell, 't', 'b');
        else if (isError(value)) setAttr(cell, 't', 'e');
        const kept =
          typeof value === 'boolean'
            ? value
              ? '1'
              : '0'
            : isError(value)
              ? value.message
              : String(value);
        cell.children.push(el('v', {}, [textNode(kept)]));
      }
    }
  }
}

async function outlineOf(book: Book): Promise<DocumentOutline> {
  const parts: OutlinePart[] = [];
  const values = await readValues(
    book.pack,
    book.workbook,
    book.root,
    book.sheets,
    await sharedStrings(book)
  );
  for (const sheet of book.sheets) {
    const charts = await values.charts(sheet.name);
    parts.push({
      id: sheet.id,
      label: sheet.name,
      layout: null,
      fields: [],
      notes: null,
      grid: await gridOf(book, sheet, values, charts),
      editable: true,
      charts,
    });
  }
  return {
    kind: 'workbook',
    parts,
    layouts: [],
    supports: [
      'move',
      'remove',
      'add',
      'rename',
      'setText',
      'insertRows',
      'removeRows',
      'insertColumns',
      'removeColumns',
      'setColumnWidth',
    ],
  };
}

function sheetOf(book: Book, id: string): { sheet: Sheet; index: number } {
  const index = book.sheets.findIndex((sheet) => sheet.id === id);
  if (index === -1) throw new EditError('NO_SUCH_TARGET', 'The workbook has no such sheet.');
  return { sheet: book.sheets[index], index };
}

/**
 * Rewrites what counts tabs by position — a name scoped to a sheet, the
 * tab the workbook opens on — after the tabs changed: `map` gives each
 * old position its new one, or null for a tab that is gone.
 */
function renumberTabs(book: Book, map: (number | null)[]): void {
  const names = child(book.root, 'definedNames');
  for (const name of elements(names ?? el('none'), 'definedName')) {
    const scope = attr(name, 'localSheetId');
    if (scope === null) continue;
    const now = map[Number(scope)];
    if (now === null || now === undefined) removeChild(names!, name);
    else setAttr(name, 'localSheetId', String(now));
  }
  if (names && elements(names).length === 0) removeChild(book.root, names);
  for (const view of elements(child(book.root, 'bookViews') ?? el('none'), 'workbookView')) {
    for (const key of ['activeTab', 'firstSheet']) {
      const tab = attr(view, key);
      if (tab === null) continue;
      const now = map[Number(tab)];
      if (now === null || now === undefined) removeAttr(view, key);
      else setAttr(view, key, String(now));
    }
  }
}

/** Runs `change` on the tab list and renumbers whatever counted the tabs as they were. */
function retab(book: Book, change: () => void): void {
  const before = elements(book.list, 'sheet');
  change();
  const after = elements(book.list, 'sheet');
  renumberTabs(
    book,
    before.map((element) => {
      const now = after.indexOf(element);
      return now === -1 ? null : now;
    })
  );
}

/** A sheet's name as a formula writes it: quoted unless it is a plain word. */
const quoted = (name: string): string =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;

function nameProblem(book: Book, name: string, except: Sheet | null): string | null {
  if (name === '' || name.length > 31) return 'A sheet’s name is 1 to 31 characters.';
  if (/[[\]:*?/\\]/.test(name) || name.startsWith("'") || name.endsWith("'")) {
    return 'A sheet’s name cannot hold [ ] : * ? / \\ or begin or end with an apostrophe.';
  }
  const taken = elements(book.list, 'sheet').some(
    (element) =>
      element !== except?.element && attr(element, 'name')?.toLowerCase() === name.toLowerCase()
  );
  return taken ? 'Another sheet already has that name.' : null;
}

async function rename(book: Book, sheet: Sheet, name: string): Promise<void> {
  const problem = nameProblem(book, name, sheet);
  if (problem) throw new EditError('INVALID', problem);
  const from = [`${quoted(sheet.name)}!`, `'${sheet.name.replace(/'/g, "''")}'!`];
  const to = `${quoted(name)}!`;
  // A formula that names the sheet follows it to its new name.
  const follow = (element: XmlElement) => {
    const text = textOf(element);
    let next = text;
    for (const old of new Set(from)) {
      // Not the tail of a longer name: `Sales!` inside `NetSales!`.
      const pattern = new RegExp(
        `(^|[^A-Za-z0-9_.'])${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
        'g'
      );
      next = next.replace(pattern, (_whole, lead: string) => `${lead}${to}`);
    }
    if (next !== text) element.children = [textNode(next)];
  };
  for (const other of book.sheets) {
    for (const formula of descendants(await book.pack.root(other.part), 'f')) follow(formula);
  }
  for (const defined of elements(child(book.root, 'definedNames') ?? el('none'), 'definedName')) {
    follow(defined);
  }
  setAttr(sheet.element, 'name', name);
  sheet.name = name;
}

/** The workbook works its formulas out again when it is next opened. */
async function recalculateOnOpen(book: Book): Promise<void> {
  let calc = child(book.root, 'calcPr');
  if (!calc) {
    calc = el('calcPr');
    // The schema puts it after the sheets and the names defined on them.
    insertAfter(book.root, child(book.root, 'definedNames') ?? book.list, calc);
  }
  setAttr(calc, 'fullCalcOnLoad', '1');
  // The order Excel last calculated in names cells that may no longer hold a formula.
  const chain = await book.pack.related(book.workbook, 'calcChain');
  if (chain) {
    book.pack.remove(chain.target);
    await book.pack.dropContentType(chain.target);
    await book.pack.unrelate(book.workbook, chain.id);
  }
}

const isNumber = (text: string): boolean =>
  /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text) && Number.isFinite(Number(text));

async function setCell(book: Book, sheet: Sheet, reference: string, text: string): Promise<void> {
  const at = parseCell(reference);
  if (!at) throw new EditError('NO_SUCH_TARGET', 'That is not a cell.');
  const root = await book.pack.root(sheet.part);
  let data = child(root, 'sheetData');
  if (!data) {
    data = el('sheetData');
    root.children.push(data);
  }
  const rows = elements(data, 'row');
  let row = rows.find((candidate) => Number(attr(candidate, 'r')) === at.row) ?? null;
  if (!row) {
    if (text === '') return;
    row = el('row', { r: String(at.row) });
    const before = [...rows].reverse().find((candidate) => Number(attr(candidate, 'r')) < at.row);
    if (before) insertAfter(data, before, row);
    else data.children.unshift(row);
  }
  const cells = elements(row, 'c');
  let cell = cells.find((candidate) => attr(candidate, 'r') === reference) ?? null;
  const shared = cell && child(cell, 'f');
  if (shared && ['shared', 'array', 'dataTable'].includes(attr(shared, 't') ?? '')) {
    throw new EditError(
      'UNSUPPORTED',
      `${reference} is part of a formula that fills a range, and is not changed here.`
    );
  }
  if (!cell) {
    if (text === '') return;
    cell = el('c', { r: reference });
    const before = [...cells]
      .reverse()
      .find((candidate) => (parseCell(attr(candidate, 'r') ?? '')?.column ?? -1) < at.column);
    if (before) insertAfter(row, before, cell);
    else row.children.unshift(cell);
  }
  // The style stays; what the cell holds is replaced.
  cell.children = [];
  removeAttr(cell, 't');
  if (text.startsWith('=') && text.length > 1) {
    cell.children.push(el('f', {}, [textNode(text.slice(1))]));
  } else if (isNumber(text.trim())) {
    cell.children.push(el('v', {}, [textNode(text.trim())]));
  } else if (/^(true|false)$/i.test(text.trim())) {
    setAttr(cell, 't', 'b');
    cell.children.push(el('v', {}, [text.trim().toLowerCase() === 'true' ? '1' : '0']));
  } else if (text !== '') {
    setAttr(cell, 't', 'inlineStr');
    cell.children.push(
      el('is', {}, [el('t', { 'xml:space': 'preserve' }, [textNode(text.replace(/\r\n?/g, '\n'))])])
    );
  }
  await recalculateOnOpen(book);
}

async function addSheet(book: Book, after: Sheet | null): Promise<Sheet> {
  let number = elements(book.list, 'sheet').length + 1;
  while (nameProblem(book, `Sheet${number}`, null)) number += 1;
  const name = `Sheet${number}`;
  const part = book.pack.freeName('xl/worksheets/sheet', '.xml');
  book.pack.put(part, {
    prolog: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
    root: el('worksheet', { xmlns: MAIN_NS, 'xmlns:r': REL }, [el('sheetData')]),
  });
  await book.pack.setContentType(part, SHEET_TYPE);
  const relId = await book.pack.relate(book.workbook, `${REL}/worksheet`, part);
  let highest = 0;
  for (const element of elements(book.list, 'sheet')) {
    highest = Math.max(highest, Number(attr(element, 'sheetId')) || 0);
  }
  const id = String(highest + 1);
  // Some writers declare the relationships prefix on each sheet, not on the workbook.
  const element = el('sheet', {
    ...(attr(book.root, 'xmlns:r') === null ? { 'xmlns:r': REL } : {}),
    name,
    sheetId: id,
    'r:id': relId,
  });
  const sheet: Sheet = { id, element, name, part };
  retab(book, () => {
    if (after) insertAfter(book.list, after.element, element);
    else book.list.children.unshift(element);
  });
  book.sheets.splice(after ? book.sheets.indexOf(after) + 1 : 0, 0, sheet);
  return sheet;
}

async function applyOp(book: Book, op: EditOp): Promise<Done> {
  switch (op.op) {
    case 'setText': {
      const { sheet, index } = sheetOf(book, op.part);
      await setCell(book, sheet, op.field, op.text);
      return { op: op.op, text: `Edited sheet ${index + 1}` };
    }
    case 'rename': {
      const { sheet, index } = sheetOf(book, op.part);
      await rename(book, sheet, op.name.trim());
      return { op: op.op, text: `Renamed sheet ${index + 1}` };
    }
    case 'move': {
      const { sheet, index } = sheetOf(book, op.part);
      if (op.to >= book.sheets.length) throw new EditError('INVALID', 'There is no such place.');
      book.sheets.splice(index, 1);
      book.sheets.splice(op.to, 0, sheet);
      retab(book, () => {
        removeChild(book.list, sheet.element);
        const next = book.sheets[op.to + 1];
        if (next)
          book.list.children.splice(book.list.children.indexOf(next.element), 0, sheet.element);
        else book.list.children.push(sheet.element);
      });
      return { op: op.op, text: `Moved sheet ${index + 1} to ${op.to + 1}` };
    }
    case 'remove': {
      const { sheet, index } = sheetOf(book, op.part);
      const visible = book.sheets.filter(
        (other) => !['hidden', 'veryHidden'].includes(attr(other.element, 'state') ?? '')
      );
      if (book.sheets.length === 1 || (visible.length === 1 && visible[0] === sheet)) {
        throw new EditError('INVALID', 'A workbook keeps at least one sheet to show.');
      }
      retab(book, () => removeChild(book.list, sheet.element));
      const relId = attr(sheet.element, 'r:id');
      if (relId) await book.pack.unrelate(book.workbook, relId);
      book.pack.remove(sheet.part);
      book.pack.remove(OfficePackage.relsOf(sheet.part));
      await book.pack.dropContentType(sheet.part);
      book.sheets.splice(index, 1);
      // Formulas elsewhere that read the sheet now have nothing to read.
      await recalculateOnOpen(book);
      return { op: op.op, text: `Removed sheet ${index + 1}` };
    }
    case 'add': {
      const after = op.after === null ? null : sheetOf(book, op.after).sheet;
      const added = await addSheet(book, after);
      return { op: op.op, text: `Added sheet ${book.sheets.indexOf(added) + 1}` };
    }
    case 'insertRows':
    case 'removeRows':
    case 'insertColumns':
    case 'removeColumns': {
      const { sheet, index } = sheetOf(book, op.part);
      const rows = op.op === 'insertRows' || op.op === 'removeRows';
      const remove = op.op === 'removeRows' || op.op === 'removeColumns';
      await shiftSheet(book, sheet, {
        axis: rows ? 'row' : 'column',
        at: op.at,
        count: op.count,
        remove,
      });
      await recalculateOnOpen(book);
      const what = `${op.count === 1 ? 'a' : op.count} ${rows ? 'row' : 'column'}${op.count === 1 ? '' : 's'}`;
      return {
        op: op.op,
        text: `${remove ? 'Removed' : 'Added'} ${what} ${remove ? 'from' : 'to'} sheet ${index + 1}`,
      };
    }
    case 'setColumnWidth': {
      const { sheet, index } = sheetOf(book, op.part);
      setColumnWidth(await book.pack.root(sheet.part), op.column, op.width);
      return { op: op.op, text: `Resized a column of sheet ${index + 1}` };
    }
    default:
      throw new EditError('UNSUPPORTED', 'A workbook does not take that change.');
  }
}

export const xlsxEditor: DocumentEditor = {
  kind: 'workbook',
  extensions: ['xlsx'],
  async read(bytes) {
    return outlineOf(await openBook(bytes));
  },
  async apply(bytes, ops): Promise<AppliedEdit> {
    const book = await openBook(bytes);
    const before = book.sheets.map((sheet) => sheet.id);
    const done: Done[] = [];
    for (const op of ops) done.push(await applyOp(book, op));
    await storeResults(book);
    const moved: Record<string, string | null> = {};
    for (const id of before) {
      if (!book.sheets.some((sheet) => sheet.id === id)) moved[id] = null;
    }
    return {
      bytes: await book.pack.save(),
      outline: await outlineOf(book),
      summary: summarize(done),
      moved,
    };
  },
};
