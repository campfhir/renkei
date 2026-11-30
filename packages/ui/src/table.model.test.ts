/**
 * What a data table does when a person sorts, searches and pages it.
 */

import {
  cellText,
  initialTable,
  isNumericColumn,
  tablePage,
  tableReducer,
  visibleRows,
  type TableAction,
  type TableCell,
} from './table.model';

const ROWS: TableCell[][] = [
  ['Bolt', 12, 'Hardware'],
  ['anvil', 3, 'Hardware'],
  ['Cable', null, 'Electrical'],
  ['Drill', 40, 'Tools'],
];

const after = (...actions: TableAction[]) => actions.reduce(tableReducer, initialTable);
const names = (rows: readonly (readonly TableCell[])[]) => rows.map((row) => row[0]);

describe('sorting', () => {
  it('rows start in the order they came in', () => {
    expect(names(visibleRows(ROWS, initialTable))).toEqual(['Bolt', 'anvil', 'Cable', 'Drill']);
  });

  it('a press on a heading sorts up by it, whatever the letters’ case', () => {
    const state = after({ type: 'headerPressed', column: 0 });
    expect(names(visibleRows(ROWS, state))).toEqual(['anvil', 'Bolt', 'Cable', 'Drill']);
  });

  it('a second press sorts down, and a third puts the rows back', () => {
    const press: TableAction = { type: 'headerPressed', column: 1 };
    expect(names(visibleRows(ROWS, after(press, press)))).toEqual([
      'Drill',
      'Bolt',
      'anvil',
      'Cable',
    ]);
    expect(after(press, press, press)).toEqual(initialTable);
  });

  it('numbers sort as numbers, and an empty cell is last either way', () => {
    const up = after({ type: 'headerPressed', column: 1 });
    expect(names(visibleRows(ROWS, up))).toEqual(['anvil', 'Bolt', 'Drill', 'Cable']);
  });

  it('rows that tie keep the order they came in', () => {
    const state = after({ type: 'headerPressed', column: 2 });
    expect(names(visibleRows(ROWS, state))).toEqual(['Cable', 'Bolt', 'anvil', 'Drill']);
  });
});

describe('searching', () => {
  it('keeps the rows with the words in any cell', () => {
    const state = after({ type: 'searched', query: ' hard ' });
    expect(names(visibleRows(ROWS, state))).toEqual(['Bolt', 'anvil']);
  });

  it('finds a number by how it is written', () => {
    expect(names(visibleRows(ROWS, after({ type: 'searched', query: '40' })))).toEqual(['Drill']);
  });

  it('goes back to the first page', () => {
    const state = after({ type: 'pageTurned', page: 3 }, { type: 'searched', query: 'a' });
    expect(state.page).toBe(0);
  });
});

describe('paging', () => {
  it('shows one page and says which rows it is', () => {
    const page = tablePage(ROWS, after({ type: 'pageTurned', page: 1 }), 3);
    expect(names(page.rows)).toEqual(['Drill']);
    expect(page).toMatchObject({ page: 1, pages: 2, matching: 4, range: '4–4 of 4' });
  });

  it('a page past the end is the last one', () => {
    expect(tablePage(ROWS, after({ type: 'pageTurned', page: 9 }), 3).page).toBe(1);
  });

  it('a search that finds nothing says so', () => {
    const page = tablePage(ROWS, after({ type: 'searched', query: 'zzz' }), 3);
    expect(page).toMatchObject({ rows: [], pages: 1, range: '0 of 0' });
  });
});

describe('cells', () => {
  it('a number has its thousands apart; an empty cell is blank', () => {
    expect(cellText(1284.5)).toBe('1,284.5');
    expect(cellText(null)).toBe('');
    expect(cellText(true)).toBe('true');
  });

  it('a column of numbers, gaps allowed, is numeric; one with text is not', () => {
    expect(isNumericColumn(ROWS, 1)).toBe(true);
    expect(isNumericColumn(ROWS, 0)).toBe(false);
    expect(isNumericColumn([[null]], 0)).toBe(false);
  });
});
