/**
 * Excel formulas, worked out: a formula's text is parsed once into a
 * tree, and a calculator walks the tree over a workbook's cells, asking
 * for each cell a formula names and working that one out first. The
 * functions themselves (SUM, VLOOKUP, TEXT…) are formulajs's; what is
 * here is the grammar, references and ranges, and the handful of
 * functions that need to see a reference or leave an argument alone
 * (IF, IFERROR, ROW…).
 *
 * A value is what a cell can hold: a number, text, true or false,
 * nothing, or an error, which is an `Error` whose message is the code a
 * sheet shows (`#DIV/0!`). A day is its serial number, as Excel keeps it.
 * What cannot be worked out is an error in the cell, never a throw.
 *
 * Pure: it reads cells through `WorkbookSource` and knows no file format,
 * so the workbook editor and the chat's sheet preview both use it.
 */

import * as formulajs from '@formulajs/formulajs';

export type Scalar = number | string | boolean | null | Error;
export type Value = Scalar | Scalar[][];

export interface SourceCell {
  /** The formula without its `=`, when the cell is one. */
  formula?: string;
  /**
   * For a cell that shares another's formula: where that formula was
   * written, so its relative references move with this cell.
   */
  anchor?: { row: number; column: number };
  /** What the cell holds when it is not a formula. */
  value: Scalar;
}

export interface SheetSource {
  /** Rows and columns count from 1. */
  cell(row: number, column: number): SourceCell | undefined;
  /** The last row and column that hold anything: where a whole-column range ends. */
  rows: number;
  columns: number;
}

export interface WorkbookSource {
  /** A sheet by its name, whatever its case. */
  sheet(name: string): SheetSource | null;
  /** What a defined name stands for, as a formula without `=`; null for none. */
  name?(name: string, sheet: string): string | null;
}

export const error = (code: string): Error => new Error(code);
export const isError = (value: unknown): value is Error => value instanceof Error;

/** The most cells one range hands a function: past it the answer is an error, not a hang. */
const MAX_RANGE_CELLS = 500_000;
const MS_PER_DAY = 86_400_000;
/** 1970-01-01 as a serial day. */
const UNIX_EPOCH = 25_569;

/** A moment as Excel's serial day, by its wall-clock parts. */
export function serialOf(date: Date): number {
  const utc = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds()
  );
  return utc / MS_PER_DAY + UNIX_EPOCH;
}

// ── The grammar ─────────────────────────────────────────────────────────

interface Corner {
  /** Null for a whole row (`2:4`) or a whole column (`A:C`). */
  row: number | null;
  column: number | null;
  rowFixed: boolean;
  columnFixed: boolean;
}

type Node =
  | { kind: 'value'; value: Scalar }
  | { kind: 'range'; sheet: string | null; from: Corner; to: Corner; single: boolean }
  | { kind: 'name'; name: string; sheet: string | null }
  | { kind: 'call'; name: string; args: Node[] }
  | { kind: 'unary'; op: '-' | '+' | '%'; operand: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node };

const columnNumber = (letters: string): number =>
  [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

const SHEET = /^(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!/;
const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\w(.])/;
const COLUMNS = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(])/;
const ROWS = /^(\$?)(\d{1,7}):(\$?)(\d{1,7})/;
const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const WORD = /^[A-Za-z_\\][\w.\\]*/;
const ERROR_CODE = /^#(?:N\/A|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|NULL!)/i;
const COMPARE = /^(?:<>|<=|>=|=|<|>)/;

class Parser {
  private at = 0;
  constructor(private readonly text: string) {}

  parse(): Node {
    const node = this.comparison();
    this.space();
    if (this.at < this.text.length) throw new Error('unexpected');
    return node;
  }

  private rest(): string {
    return this.text.slice(this.at);
  }

  private space(): void {
    while (/\s/.test(this.text[this.at] ?? '')) this.at += 1;
  }

  private take(pattern: RegExp): RegExpExecArray | null {
    const match = pattern.exec(this.rest());
    if (match) this.at += match[0].length;
    return match;
  }

  private eat(char: string): boolean {
    this.space();
    if (this.text[this.at] !== char) return false;
    this.at += 1;
    return true;
  }

  private comparison(): Node {
    let left = this.joined();
    for (;;) {
      this.space();
      const op = this.take(COMPARE);
      if (!op) return left;
      left = { kind: 'binary', op: op[0], left, right: this.joined() };
    }
  }

  private joined(): Node {
    let left = this.sum();
    while (this.eat('&')) left = { kind: 'binary', op: '&', left, right: this.sum() };
    return left;
  }

  private sum(): Node {
    let left = this.product();
    for (;;) {
      if (this.eat('+')) left = { kind: 'binary', op: '+', left, right: this.product() };
      else if (this.eat('-')) left = { kind: 'binary', op: '-', left, right: this.product() };
      else return left;
    }
  }

  private product(): Node {
    let left = this.power();
    for (;;) {
      if (this.eat('*')) left = { kind: 'binary', op: '*', left, right: this.power() };
      else if (this.eat('/')) left = { kind: 'binary', op: '/', left, right: this.power() };
      else return left;
    }
  }

  private power(): Node {
    let left = this.signed();
    while (this.eat('^')) left = { kind: 'binary', op: '^', left, right: this.signed() };
    return left;
  }

  private signed(): Node {
    if (this.eat('-')) return { kind: 'unary', op: '-', operand: this.signed() };
    if (this.eat('+')) return { kind: 'unary', op: '+', operand: this.signed() };
    let node = this.primary();
    while (this.eat('%')) node = { kind: 'unary', op: '%', operand: node };
    return node;
  }

  private primary(): Node {
    this.space();
    if (this.eat('(')) {
      const inner = this.comparison();
      if (!this.eat(')')) throw new Error('unclosed');
      return inner;
    }
    if (this.text[this.at] === '"') return { kind: 'value', value: this.string() };
    const code = this.take(ERROR_CODE);
    if (code) return { kind: 'value', value: error(code[0].toUpperCase()) };

    const sheetMatch = this.take(SHEET);
    const sheet = sheetMatch ? (sheetMatch[1]?.replace(/''/g, "'") ?? sheetMatch[2]) : null;
    const reference = this.reference(sheet);
    if (reference) return reference;
    if (!sheet) {
      const number = this.take(NUMBER);
      if (number) return { kind: 'value', value: Number(number[0]) };
    }
    const word = this.take(WORD);
    if (!word) throw new Error('unexpected');
    if (!sheet && this.text[this.at] === '(') {
      this.at += 1;
      return { kind: 'call', name: word[0].toUpperCase(), args: this.args() };
    }
    const upper = word[0].toUpperCase();
    if (!sheet && (upper === 'TRUE' || upper === 'FALSE')) {
      return { kind: 'value', value: upper === 'TRUE' };
    }
    return { kind: 'name', name: word[0], sheet };
  }

  /** A cell, a block of cells, whole columns or whole rows. */
  private reference(sheet: string | null): Node | null {
    const columns = this.take(COLUMNS);
    if (columns) {
      const side = (fixed: string, letters: string): Corner => ({
        row: null,
        column: columnNumber(letters),
        rowFixed: true,
        columnFixed: fixed === '$',
      });
      return {
        kind: 'range',
        sheet,
        from: side(columns[1], columns[2]),
        to: side(columns[3], columns[4]),
        single: false,
      };
    }
    const first = this.take(CELL);
    if (first) {
      const from = corner(first);
      if (this.text[this.at] === ':') {
        const mark = this.at;
        this.at += 1;
        const second = this.take(CELL);
        if (second) return { kind: 'range', sheet, from, to: corner(second), single: false };
        this.at = mark;
      }
      return { kind: 'range', sheet, from, to: from, single: true };
    }
    const rows = this.take(ROWS);
    if (rows) {
      const side = (fixed: string, digits: string): Corner => ({
        row: Number(digits),
        column: null,
        rowFixed: fixed === '$',
        columnFixed: true,
      });
      return {
        kind: 'range',
        sheet,
        from: side(rows[1], rows[2]),
        to: side(rows[3], rows[4]),
        single: false,
      };
    }
    return null;
  }

  private string(): string {
    let out = '';
    this.at += 1;
    for (;;) {
      const char = this.text[this.at];
      if (char === undefined) throw new Error('unclosed');
      this.at += 1;
      if (char !== '"') out += char;
      else if (this.text[this.at] === '"') {
        out += '"';
        this.at += 1;
      } else return out;
    }
  }

  private args(): Node[] {
    const args: Node[] = [];
    if (this.eat(')')) return args;
    for (;;) {
      this.space();
      // Nothing between two commas is an argument left out.
      if (this.text[this.at] === ',' || this.text[this.at] === ')') {
        args.push({ kind: 'value', value: null });
      } else args.push(this.comparison());
      if (this.eat(')')) return args;
      if (!this.eat(',')) throw new Error('unclosed');
    }
  }
}

function corner(match: RegExpExecArray): Corner {
  return {
    row: Number(match[4]),
    column: columnNumber(match[2]),
    rowFixed: match[3] === '$',
    columnFixed: match[1] === '$',
  };
}

const parsed = new Map<string, Node | null>();

/** A formula's tree, or null when it is not one this reads. */
function parse(formula: string): Node | null {
  let node = parsed.get(formula);
  if (node === undefined) {
    try {
      node = new Parser(formula).parse();
    } catch {
      node = null;
    }
    if (parsed.size > 5000) parsed.clear();
    parsed.set(formula, node);
  }
  return node;
}

// ── Working a tree out ──────────────────────────────────────────────────

/** Where a formula is being worked out: its cell, and how far it sits from where it was written. */
interface Place {
  sheet: string;
  row: number;
  column: number;
  down: number;
  across: number;
}

interface Block {
  sheet: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
}

const isRange = (value: Value): value is Scalar[][] => Array.isArray(value);

/** One value of a range used where one is wanted: its only cell, else an error. */
function single(value: Value): Scalar {
  if (!isRange(value)) return value;
  return value.length === 1 && value[0].length === 1 ? value[0][0] : error('#VALUE!');
}

function toNumber(value: Scalar): number | Error {
  if (isError(value)) return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || value === '') return 0;
  const text = value.trim();
  const number = /%$/.test(text) ? Number(text.slice(0, -1)) / 100 : Number(text.replace(/,/g, ''));
  return text !== '' && Number.isFinite(number) ? number : error('#VALUE!');
}

/** A number as text the way a cell joins it: no stray binary digits. */
export function numberText(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toPrecision(15)));
}

function toText(value: Scalar): string | Error {
  if (isError(value)) return value;
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return typeof value === 'number' ? numberText(value) : value;
}

/** Numbers sort before text, text before true and false, as a sheet orders them. */
function compare(left: Scalar, right: Scalar): number {
  const rank = (value: Scalar) =>
    typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
  const blank = (value: Scalar, other: Scalar): Scalar =>
    value !== null
      ? value
      : typeof other === 'string'
        ? ''
        : typeof other === 'boolean'
          ? false
          : 0;
  const a = blank(left, right);
  const b = blank(right, left);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'string' && typeof b === 'string') {
    return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  }
  return Number(a) - Number(b);
}

function finite(value: number): number | Error {
  return Number.isFinite(value) ? value : error('#NUM!');
}

function binary(op: string, left: Scalar, right: Scalar): Scalar {
  if (isError(left)) return left;
  if (isError(right)) return right;
  if (op === '&') {
    const a = toText(left);
    const b = toText(right);
    return isError(a) ? a : isError(b) ? b : a + b;
  }
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const order = compare(left, right);
    if (op === '=') return order === 0;
    if (op === '<>') return order !== 0;
    if (op === '<') return order < 0;
    if (op === '>') return order > 0;
    return op === '<=' ? order <= 0 : order >= 0;
  }
  const a = toNumber(left);
  const b = toNumber(right);
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (op === '+') return finite(a + b);
  if (op === '-') return finite(a - b);
  if (op === '*') return finite(a * b);
  if (op === '/') return b === 0 ? error('#DIV/0!') : finite(a / b);
  return finite(a ** b);
}

/** The functions that take an error as an answer to work with, not a reason to stop. */
const TAKES_ERRORS = new Set([
  'ISERROR',
  'ISERR',
  'ISNA',
  'ISBLANK',
  'ISTEXT',
  'ISNONTEXT',
  'ISNUMBER',
  'ISLOGICAL',
  'ERROR.TYPE',
  'TYPE',
  'AGGREGATE',
  'COUNT',
  'COUNTA',
]);

type LibraryFunction = (...args: unknown[]) => unknown;
const isFunction = (value: unknown): value is LibraryFunction => typeof value === 'function';

/** A function of formulajs by its sheet name: `STDEV.S` is `STDEV.S` there, a name within a name. */
function libraryFunction(name: string): LibraryFunction | null {
  let found: unknown = formulajs;
  for (const part of name
    .replace(/^_XLFN\./, '')
    .replace(/^_XLWS\./, '')
    .split('.')) {
    if (found === null || (typeof found !== 'object' && !isFunction(found))) return null;
    found = Object.hasOwn(found, part) ? Reflect.get(found, part) : undefined;
  }
  return isFunction(found) ? found : null;
}

/** What a function of the library answered, as a cell's value. */
function fromLibrary(answer: unknown): { value: Scalar; day: boolean } {
  let value = answer;
  while (Array.isArray(value)) value = value[0];
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? { value: error('#VALUE!'), day: false }
      : { value: serialOf(value), day: true };
  }
  if (isError(value)) return { value: error(value.message), day: false };
  if (typeof value === 'number') {
    return { value: Number.isNaN(value) ? error('#NUM!') : finite(value), day: false };
  }
  if (typeof value === 'string' || typeof value === 'boolean') return { value, day: false };
  return { value: value === null || value === undefined ? null : error('#VALUE!'), day: false };
}

export interface Calculated {
  value: Scalar;
  /** The formula answered a day (DATE, TODAY…): a cell with no format of its own shows it as one. */
  day: boolean;
}

export interface Calculator {
  /** What a cell comes to: its formula worked out, or what it holds. */
  cell(sheet: string, row: number, column: number): Calculated;
  /** The cells a reference names (`Sheet1!$A$2:$A$9`), as rows of values; null when it names none. */
  range(reference: string, sheet: string): Scalar[][] | null;
  /** A formula worked out as if it stood in a cell of `sheet`. */
  evaluate(formula: string, sheet: string): Calculated;
}

export function createCalculator(book: WorkbookSource): Calculator {
  const done = new Map<string, Calculated>();
  const underway = new Set<string>();

  function cell(sheetName: string, row: number, column: number): Calculated {
    const sheet = book.sheet(sheetName);
    if (!sheet) return { value: error('#REF!'), day: false };
    const source = sheet.cell(row, column);
    if (!source) return { value: null, day: false };
    if (source.formula === undefined) return { value: source.value, day: false };
    const key = `${sheetName.toLowerCase()}!${row},${column}`;
    const known = done.get(key);
    if (known) return known;
    // A formula that comes back to itself has no answer.
    if (underway.has(key)) return { value: error('#CIRC!'), day: false };
    underway.add(key);
    let answer: Calculated;
    try {
      answer = run(source.formula, {
        sheet: sheetName,
        row,
        column,
        down: source.anchor ? row - source.anchor.row : 0,
        across: source.anchor ? column - source.anchor.column : 0,
      });
    } catch {
      // Too deep a chain of cells, or a function that threw.
      answer = { value: error('#VALUE!'), day: false };
    }
    underway.delete(key);
    done.set(key, answer);
    return answer;
  }

  function run(formula: string, place: Place): Calculated {
    const tree = parse(formula);
    if (!tree) return { value: error('#NAME?'), day: false };
    let day = false;
    const value = single(
      evaluate(tree, place, (wasDay) => {
        day = wasDay;
      })
    );
    return { value, day: day && typeof value === 'number' };
  }

  function blockOf(node: Extract<Node, { kind: 'range' }>, place: Place): Block | Error {
    const sheetName = node.sheet ?? place.sheet;
    const sheet = book.sheet(sheetName);
    if (!sheet) return error('#REF!');
    const row = (at: Corner) => (at.row === null ? null : at.row + (at.rowFixed ? 0 : place.down));
    const column = (at: Corner) =>
      at.column === null ? null : at.column + (at.columnFixed ? 0 : place.across);
    const rows = [row(node.from) ?? 1, row(node.to) ?? Math.max(sheet.rows, 1)];
    const columns = [column(node.from) ?? 1, column(node.to) ?? Math.max(sheet.columns, 1)];
    const block = {
      sheet: sheetName,
      top: Math.min(...rows),
      bottom: Math.max(...rows),
      left: Math.min(...columns),
      right: Math.max(...columns),
    };
    return block.top < 1 || block.left < 1 ? error('#REF!') : block;
  }

  function cellsOf(block: Block): Scalar[][] | Error {
    const sheet = book.sheet(block.sheet);
    // Past what the sheet holds is empty; a range is not read further than that.
    const bottom = Math.min(block.bottom, Math.max(sheet?.rows ?? 0, block.top));
    const right = Math.min(block.right, Math.max(sheet?.columns ?? 0, block.left));
    if ((bottom - block.top + 1) * (right - block.left + 1) > MAX_RANGE_CELLS) {
      return error('#VALUE!');
    }
    const rows: Scalar[][] = [];
    for (let row = block.top; row <= bottom; row += 1) {
      const line: Scalar[] = [];
      for (let column = block.left; column <= right; column += 1) {
        line.push(cell(block.sheet, row, column).value);
      }
      rows.push(line);
    }
    return rows;
  }

  function evaluate(node: Node, place: Place, sawDay: (day: boolean) => void): Value {
    switch (node.kind) {
      case 'value':
        return node.value;
      case 'range': {
        const block = blockOf(node, place);
        if (isError(block)) return block;
        if (node.single) {
          const answer = cell(block.sheet, block.top, block.left);
          sawDay(answer.day);
          return answer.value;
        }
        return cellsOf(block);
      }
      case 'name': {
        const meaning = book.name?.(node.name, node.sheet ?? place.sheet) ?? null;
        const tree = meaning === null ? null : parse(meaning);
        if (!tree) return error('#NAME?');
        // A name's references are fixed ones: it means the same from any cell.
        return evaluate(tree, { ...place, down: 0, across: 0 }, sawDay);
      }
      case 'unary': {
        const operand = single(evaluate(node.operand, place, sawDay));
        if (node.op === '+') return operand;
        const number = toNumber(operand);
        if (isError(number)) return number;
        return node.op === '-' ? -number : number / 100;
      }
      case 'binary': {
        let leftDay = false;
        let rightDay = false;
        const left = single(evaluate(node.left, place, (day) => (leftDay = day)));
        const right = single(evaluate(node.right, place, (day) => (rightDay = day)));
        // A day and a number of days make a day; two days make a number of days.
        sawDay((node.op === '+' || node.op === '-') && leftDay !== rightDay);
        return binary(node.op, left, right);
      }
      case 'call':
        return call(node, place, sawDay);
    }
  }

  function call(
    node: Extract<Node, { kind: 'call' }>,
    place: Place,
    sawDay: (day: boolean) => void
  ): Value {
    const { name, args } = node;
    const one = (index: number): Scalar =>
      args[index] ? single(evaluate(args[index], place, sawDay)) : null;
    const quiet = () => undefined;
    switch (name) {
      case 'IF': {
        const test = single(evaluate(args[0] ?? { kind: 'value', value: null }, place, quiet));
        if (isError(test)) return test;
        const truth = typeof test === 'string' ? error('#VALUE!') : toNumber(test);
        if (isError(truth)) return truth;
        if (truth !== 0) return args[1] ? one(1) : true;
        return args[2] ? one(2) : false;
      }
      case 'IFERROR':
      case 'IFNA': {
        const first = one(0);
        const caught = isError(first) && (name === 'IFERROR' || first.message === '#N/A');
        return caught ? one(1) : first;
      }
      case 'IFS': {
        for (let index = 0; index + 1 < args.length; index += 2) {
          const test = single(evaluate(args[index], place, quiet));
          if (isError(test)) return test;
          if (test !== false && test !== 0 && test !== null && test !== '') return one(index + 1);
        }
        return error('#N/A');
      }
      // The library knows only its own errors; these ask about any.
      case 'ISERROR':
      case 'ISERR':
      case 'ISNA': {
        const value = one(0);
        if (!isError(value)) return false;
        const missing = value.message === '#N/A';
        return name === 'ISERROR' || (name === 'ISNA' ? missing : !missing);
      }
      case 'ROW':
      case 'COLUMN':
      case 'ROWS':
      case 'COLUMNS': {
        const target = args[0];
        if (!target)
          return name === 'ROW' ? place.row : name === 'COLUMN' ? place.column : error('#VALUE!');
        if (target.kind !== 'range') {
          const value = evaluate(target, place, quiet);
          if (!isRange(value)) return isError(value) ? value : 1;
          return name === 'ROWS' ? value.length : name === 'COLUMNS' ? (value[0]?.length ?? 0) : 1;
        }
        const block = blockOf(target, place);
        if (isError(block)) return block;
        if (name === 'ROW') return block.top;
        if (name === 'COLUMN') return block.left;
        return name === 'ROWS' ? block.bottom - block.top + 1 : block.right - block.left + 1;
      }
      case 'INDIRECT': {
        const text = one(0);
        if (isError(text)) return text;
        const tree = typeof text === 'string' ? parse(text) : null;
        if (!tree || tree.kind !== 'range') return error('#REF!');
        return evaluate(tree, { ...place, down: 0, across: 0 }, sawDay);
      }
      case 'XLOOKUP': {
        const wanted = one(0);
        if (isError(wanted)) return wanted;
        const among = args[1] ? evaluate(args[1], place, quiet) : null;
        const answers = args[2] ? evaluate(args[2], place, quiet) : null;
        if (isError(among)) return among;
        if (isError(answers)) return answers;
        const keys = (isRange(among) ? among : [[among]]).flat();
        const values = (isRange(answers) ? answers : [[answers]]).flat();
        const at = keys.findIndex((key) => !isError(key) && compare(key, wanted) === 0);
        if (at === -1 || at >= values.length) return args[3] ? one(3) : error('#N/A');
        return values[at];
      }
    }
    const library = libraryFunction(name);
    if (!library) return error('#NAME?');
    const values: Value[] = [];
    for (const arg of args) {
      const value = evaluate(arg, place, quiet);
      if (isError(value) && !TAKES_ERRORS.has(name)) return value;
      values.push(value);
    }
    const answer = fromLibrary(library(...values));
    sawDay(answer.day);
    return answer.value;
  }

  return {
    cell,
    range(reference, sheet) {
      const tree = parse(reference.replace(/^=/, ''));
      if (!tree || tree.kind !== 'range') return null;
      const block = blockOf(tree, { sheet, row: 1, column: 1, down: 0, across: 0 });
      if (isError(block)) return null;
      const cells = cellsOf(block);
      return isError(cells) ? null : cells;
    },
    evaluate(formula, sheet) {
      try {
        return run(formula.replace(/^=/, ''), { sheet, row: 1, column: 1, down: 0, across: 0 });
      } catch {
        return { value: error('#VALUE!'), day: false };
      }
    },
  };
}
