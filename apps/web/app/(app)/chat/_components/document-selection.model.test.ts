import type { DocumentOutline, OutlinePart } from '@renkei/document-edit/pure';
import {
  NO_PARTS,
  cellsToHtml,
  cellsToText,
  clearOps,
  copiedCells,
  gridSelectionReducer,
  partSelectionReducer,
  partsClip,
  pasteOps,
  pastedParagraphs,
  selectedRect,
  severalCells,
  structureChoices,
  textToCells,
  type Cell,
  type GridSelectionAction,
  type GridSelectionState,
  type PartSelection,
  type PartSelectionAction,
} from './document-selection.model';

const ROWS = [
  ['Region', 'Units', ''],
  ['EMEA', '1200', ''],
  ['APAC', '900', ''],
  ['', '', ''],
];
const sheet: OutlinePart = {
  id: 's1',
  label: 'Sales',
  layout: null,
  fields: [],
  notes: null,
  editable: true,
  grid: { columns: ['A', 'B', 'C'], firstRow: 1, rows: ROWS, truncated: false },
};
const size = { rows: 4, columns: 3 };
const held = (at: Cell) => ROWS[at.row]?.[at.column] ?? '';
const select = (...actions: GridSelectionAction[]): GridSelectionState =>
  actions.reduce(gridSelectionReducer, null);
const at = (row: number, column: number): Cell => ({ row, column });

describe('selecting cells', () => {
  it('a press is one cell; a drag or a press with Shift is the block between', () => {
    const one = select({ type: 'cellPressed', at: at(1, 0), extend: false });
    expect(selectedRect(one, size)).toEqual({ top: 1, left: 0, bottom: 1, right: 0 });
    expect(severalCells(one, size)).toBe(false);

    const dragged = select(
      { type: 'cellPressed', at: at(2, 1), extend: false },
      { type: 'cellReached', at: at(0, 0) },
      { type: 'released' }
    );
    expect(selectedRect(dragged, size)).toEqual({ top: 0, left: 0, bottom: 2, right: 1 });
    expect(severalCells(dragged, size)).toBe(true);
    // Once let go, the pointer passing over cells changes nothing.
    expect(gridSelectionReducer(dragged, { type: 'cellReached', at: at(3, 2) })).toBe(dragged);

    const extended = select(
      { type: 'cellPressed', at: at(0, 0), extend: false },
      { type: 'released' },
      { type: 'cellPressed', at: at(1, 1), extend: true }
    );
    expect(selectedRect(extended, size)).toEqual({ top: 0, left: 0, bottom: 1, right: 1 });
  });

  it('the caret moved to another cell by the keyboard is a new selection there; back in its own, none', () => {
    const block = select(
      { type: 'cellPressed', at: at(0, 0), extend: false },
      { type: 'cellReached', at: at(1, 1) },
      { type: 'released' }
    );
    expect(gridSelectionReducer(block, { type: 'cellEntered', at: at(0, 0) })).toBe(block);
    const moved = gridSelectionReducer(block, { type: 'cellEntered', at: at(2, 2) });
    expect(selectedRect(moved, size)).toEqual({ top: 2, left: 2, bottom: 2, right: 2 });
  });

  it('Shift with an arrow moves the far end, and stops at the edge', () => {
    const stepped = select(
      { type: 'cellPressed', at: at(3, 2), extend: false },
      { type: 'stepped', rows: -1, columns: 0, size },
      { type: 'stepped', rows: 1, columns: 0, size },
      { type: 'stepped', rows: 1, columns: 1, size }
    );
    expect(selectedRect(stepped, size)).toEqual({ top: 3, left: 2, bottom: 3, right: 2 });
  });

  it('a header is its whole row or column, Shift takes those between, the corner everything', () => {
    const rows = select(
      { type: 'rowPressed', row: 1, extend: false },
      { type: 'rowPressed', row: 2, extend: true }
    );
    expect(selectedRect(rows, size)).toEqual({ top: 1, left: 0, bottom: 2, right: 2 });
    const column = select({ type: 'columnPressed', column: 1, extend: false });
    expect(selectedRect(column, size)).toEqual({ top: 0, left: 1, bottom: 3, right: 1 });
    expect(selectedRect(select({ type: 'allChosen' }), size)).toEqual({
      top: 0,
      left: 0,
      bottom: 3,
      right: 2,
    });
  });
});

describe('copying cells', () => {
  const grid = sheet.grid!;
  it('takes the block selected, and of a whole sheet only what is written', () => {
    const block = select(
      { type: 'cellPressed', at: at(0, 0), extend: false },
      { type: 'cellReached', at: at(1, 1) }
    );
    expect(copiedCells(block, grid, held)).toEqual([
      ['Region', 'Units'],
      ['EMEA', '1200'],
    ]);
    expect(copiedCells(select({ type: 'allChosen' }), grid, held)).toEqual(
      ROWS.slice(0, 3).map((row) => row.slice(0, 2))
    );
    expect(
      copiedCells(select({ type: 'columnPressed', column: 1, extend: false }), grid, held)
    ).toEqual([['Units'], ['1200'], ['900']]);
  });

  it('is tabs and lines a spreadsheet reads, and a table for the rest', () => {
    const cells = [
      ['a', 'b\tc'],
      ['say "hi"', 'two\nlines'],
    ];
    const text = cellsToText(cells);
    expect(text).toBe('a\t"b\tc"\n"say ""hi"""\t"two\nlines"');
    expect(textToCells(text)).toEqual(cells);
    expect(cellsToHtml([['1 < 2', 'R&D']])).toBe(
      '<table><tr><td>1 &lt; 2</td><td>R&amp;D</td></tr></table>'
    );
  });

  it('reads what Excel copied, its last line break dropped', () => {
    expect(textToCells('North\t12\r\nSouth\t9\r\n')).toEqual([
      ['North', '12'],
      ['South', '9'],
    ]);
  });
});

describe('pasting and clearing', () => {
  it('writes the copied cells from the first selected cell on, skipping what already says so', () => {
    const from = select({ type: 'cellPressed', at: at(1, 0), extend: false });
    expect(
      pasteOps(
        sheet,
        from,
        [
          ['EMEA', '1500'],
          ['LATAM', '300'],
        ],
        held
      )
    ).toEqual({
      ok: true,
      ops: [
        { op: 'setText', part: 's1', field: 'B2', text: '1500' },
        { op: 'setText', part: 's1', field: 'A3', text: 'LATAM' },
        { op: 'setText', part: 's1', field: 'B3', text: '300' },
      ],
    });
  });

  it('one copied cell fills every cell selected', () => {
    const block = select(
      { type: 'cellPressed', at: at(3, 0), extend: false },
      { type: 'cellReached', at: at(3, 2) }
    );
    const write = pasteOps(sheet, block, [['x']], held);
    expect(write.ok && write.ops.map((op) => op.op === 'setText' && op.field)).toEqual([
      'A4',
      'B4',
      'C4',
    ]);
  });

  it('refuses more cells than one change carries', () => {
    const from = select({ type: 'cellPressed', at: at(0, 0), extend: false });
    const big = Array.from({ length: 101 }, () => Array.from({ length: 20 }, () => 'x'));
    expect(pasteOps(sheet, from, big, held)).toMatchObject({ ok: false });
  });

  it('Delete empties the selected cells that hold something', () => {
    const rows = select({ type: 'rowPressed', row: 2, extend: false });
    expect(clearOps(sheet, rows, held)).toEqual({
      ok: true,
      ops: [
        { op: 'setText', part: 's1', field: 'A3', text: '' },
        { op: 'setText', part: 's1', field: 'B3', text: '' },
      ],
    });
  });
});

describe('a header’s menu', () => {
  const all = () => true;
  it('puts rows in above or below the ones selected, as many as are selected, or takes them out', () => {
    const rows = select(
      { type: 'rowPressed', row: 1, extend: false },
      { type: 'rowPressed', row: 2, extend: true }
    );
    expect(structureChoices(sheet, rows, all)).toEqual([
      { label: 'Insert 2 rows above', op: { op: 'insertRows', part: 's1', at: 2, count: 2 } },
      { label: 'Insert 2 rows below', op: { op: 'insertRows', part: 's1', at: 4, count: 2 } },
      {
        label: 'Delete 2 rows',
        op: { op: 'removeRows', part: 's1', at: 2, count: 2 },
        danger: true,
      },
    ]);
  });

  it('does the same for a column, counted from 1', () => {
    const column = select({ type: 'columnPressed', column: 1, extend: false });
    expect(structureChoices(sheet, column, all).map((choice) => [choice.label, choice.op])).toEqual(
      [
        ['Insert column left', { op: 'insertColumns', part: 's1', at: 2, count: 1 }],
        ['Insert column right', { op: 'insertColumns', part: 's1', at: 3, count: 1 }],
        ['Delete column', { op: 'removeColumns', part: 's1', at: 2, count: 1 }],
      ]
    );
  });

  it('offers nothing for cells, or in a file that takes no such change', () => {
    const cells = select({ type: 'cellPressed', at: at(0, 0), extend: false });
    expect(structureChoices(sheet, cells, all)).toEqual([]);
    const rows = select({ type: 'rowPressed', row: 0, extend: false });
    expect(structureChoices(sheet, rows, () => false)).toEqual([]);
  });
});

describe('selecting paragraphs and slides', () => {
  const order = ['a', 'b', 'c', 'd'];
  const choose = (...actions: PartSelectionAction[]): PartSelection =>
    actions.reduce(partSelectionReducer, NO_PARTS);
  const block = (id: string, layout: string, text: string, indent = 0): OutlinePart => ({
    id,
    label: text,
    layout,
    fields: [{ id: 'text', role: 'body', text }],
    notes: null,
    grid: null,
    editable: true,
    indent,
  });
  const memo: DocumentOutline = {
    kind: 'document',
    layouts: [],
    supports: [],
    parts: [
      block('a', 'heading1', 'Access review'),
      block('b', 'paragraph', 'It was a <cached> session.'),
      block('c', 'bullet', 'Confirm ownership'),
      block('d', 'bullet', 'Log a test call'),
    ],
  };
  const said = (part: OutlinePart, field: string) =>
    part.fields.find((candidate) => candidate.id === field)?.text ?? '';

  it('Shift takes the run from where choosing began; Ctrl adds or drops one', () => {
    const run = choose(
      { type: 'partPressed', part: 'b', how: 'toggle', order },
      { type: 'partPressed', part: 'd', how: 'range', order }
    );
    expect(run.ids).toEqual(['b', 'c', 'd']);
    const dropped = partSelectionReducer(run, {
      type: 'partPressed',
      part: 'c',
      how: 'toggle',
      order,
    });
    expect(dropped.ids).toEqual(['b', 'd']);
    expect(choose({ type: 'allChosen', order }).ids).toEqual(order);
    // A plain press chooses nothing, and is where Shift then starts from.
    const fromPress = choose(
      { type: 'partPressed', part: 'a', how: 'range', order },
      { type: 'anchored', part: 'c' },
      { type: 'partPressed', part: 'd', how: 'range', order }
    );
    expect(fromPress.ids).toEqual(['c', 'd']);
    expect(partSelectionReducer(run, { type: 'cleared' })).toEqual(NO_PARTS);
  });

  it('a copy of paragraphs keeps headings, lists and the file’s order', () => {
    const clip = partsClip(memo, { anchor: 'd', ids: ['d', 'a', 'b', 'c'] }, said);
    expect(clip?.text).toBe(
      'Access review\nIt was a <cached> session.\n- Confirm ownership\n- Log a test call'
    );
    expect(clip?.html).toBe(
      '<h1>Access review</h1><p>It was a &lt;cached&gt; session.</p><ul><li>Confirm ownership</li><li>Log a test call</li></ul>'
    );
    expect(partsClip(memo, NO_PARTS, said)).toBeNull();
  });

  it('a copy of slides is what each says, a blank line between', () => {
    const slide = (id: string, title: string, body: string): OutlinePart => ({
      ...block(id, 'title', title),
      fields: [
        { id: 'title', role: 'title', text: title },
        { id: 'body', role: 'body', text: body },
      ],
    });
    const deck: DocumentOutline = {
      kind: 'slides',
      layouts: [],
      supports: [],
      parts: [slide('a', 'Plan', 'Step one\nStep two'), slide('b', 'Risks', '')],
    };
    const clip = partsClip(deck, { anchor: 'a', ids: ['a', 'b'] }, said);
    expect(clip?.text).toBe('Plan\nStep one\nStep two\n\nRisks');
    expect(clip?.html).toBe('<h2>Plan</h2><p>Step one<br>Step two</p><h2>Risks</h2>');
  });

  it('lines pasted into a paragraph become paragraphs after it, in order', () => {
    expect(pastedParagraphs('b', 'one\n\n two \r\nthree')).toEqual([
      { op: 'add', after: 'b', text: 'three' },
      { op: 'add', after: 'b', text: 'two' },
      { op: 'add', after: 'b', text: 'one' },
    ]);
    expect(pastedParagraphs('b', 'just one line')).toEqual([]);
  });
});
