/**
 * Shaping a table before it is drawn: keep columns, group and total, sort,
 * keep the top rows.
 */

import { NO_SHAPE, parseShape, shapeTable, type Shape } from './shape';
import type { DataTable } from './table';

const ORDERS: DataTable = {
  columns: ['Region', 'Channel', 'Amount', 'Units'],
  rows: [
    ['North', 'Web', 100, 2],
    ['South', 'Web', 40, 1],
    ['North', 'Store', 60, null],
    ['South', 'Store', 10, 4],
    ['North', 'Web', 30, 1],
  ],
};

function shape(input: unknown): Shape {
  const parsed = parseShape(input);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.shape;
}

function shaped(input: unknown, table: DataTable = ORDERS): DataTable {
  const out = shapeTable(table, shape(input));
  if (!out.ok) throw new Error(out.message);
  return out.table;
}

const refusal = (input: unknown) => {
  const parsed = parseShape(input);
  if (!parsed.ok) return parsed.message;
  const out = shapeTable(ORDERS, parsed.shape);
  return out.ok ? '' : out.message;
};

describe('no shape', () => {
  it('leaves the table as it is', () => {
    expect(shape(undefined)).toEqual(NO_SHAPE);
    expect(shaped(undefined)).toEqual(ORDERS);
  });
});

describe('grouping', () => {
  it('totals a column by another, groups in the order they were first met', () => {
    expect(shaped({ group_by: 'Region', measures: [{ column: 'Amount', how: 'sum' }] })).toEqual({
      columns: ['Region', 'Sum of Amount'],
      rows: [
        ['North', 190],
        ['South', 50],
      ],
    });
  });

  it('with nothing asked for, counts the rows of each group', () => {
    expect(shaped({ group_by: 'Channel' })).toEqual({
      columns: ['Channel', 'Count'],
      rows: [
        ['Web', 3],
        ['Store', 2],
      ],
    });
  });

  it('takes an average, the lowest and the highest, and a name of its own', () => {
    const out = shaped({
      group_by: 'Region',
      measures: [
        { column: 'Amount', how: 'average', as: 'Typical order' },
        { column: 'Amount', how: 'min' },
        { column: 'Amount', how: 'max' },
      ],
    });
    expect(out.columns).toEqual(['Region', 'Typical order', 'Lowest Amount', 'Highest Amount']);
    expect(out.rows[0]).toEqual(['North', 190 / 3, 30, 100]);
  });

  it('an empty cell is left out of a total, and of a count over its column', () => {
    const out = shaped({
      group_by: 'Region',
      measures: [
        { column: 'Units', how: 'sum' },
        { column: 'Units', how: 'count' },
      ],
    });
    expect(out.rows[0]).toEqual(['North', 3, 2]);
  });

  it('groups by two columns', () => {
    const out = shaped({
      group_by: ['Region', 'Channel'],
      measures: [{ column: 'Amount', how: 'sum' }],
    });
    expect(out.rows).toEqual([
      ['North', 'Web', 130],
      ['South', 'Web', 40],
      ['North', 'Store', 60],
      ['South', 'Store', 10],
    ]);
  });
});

describe('sorting and keeping the top', () => {
  it('sorts by a column, down when asked, and keeps the first rows', () => {
    const out = shaped({
      group_by: 'Channel',
      measures: [{ column: 'Amount', how: 'sum', as: 'Amount' }],
      sort: { column: 'Amount', descending: true },
      limit: 1,
    });
    expect(out.rows).toEqual([['Web', 170]]);
  });

  it('an empty cell sorts last either way', () => {
    const up = shaped({ sort: { column: 'Units' } });
    const down = shaped({ sort: { column: 'Units', descending: true } });
    expect(up.rows[up.rows.length - 1][2]).toBe(60);
    expect(down.rows[down.rows.length - 1][2]).toBe(60);
  });
});

describe('keeping columns', () => {
  it('keeps the ones named, in the order named', () => {
    expect(shaped({ columns: ['Amount', 'Region'], limit: 1 })).toEqual({
      columns: ['Amount', 'Region'],
      rows: [[100, 'North']],
    });
  });
});

describe('a shape that does not fit says why', () => {
  it('a column the table does not have, naming the ones it does', () => {
    expect(refusal({ group_by: 'Country' })).toBe(
      'No column named "Country". The columns are: Region, Channel, Amount, Units.'
    );
  });

  it('a total with nothing to total by', () => {
    expect(refusal({ measures: [{ column: 'Amount', how: 'sum' }] })).toMatch(
      /needs shape.group_by/
    );
  });

  it('a way of totalling that is not one of the five', () => {
    expect(
      refusal({ group_by: 'Region', measures: [{ column: 'Amount', how: 'median' }] })
    ).toMatch(/one of sum, average, count, min, max/);
  });

  it('a sum with no column, and three columns to group by', () => {
    expect(refusal({ group_by: 'Region', measures: [{ how: 'sum' }] })).toMatch(/needs the column/);
    expect(refusal({ group_by: ['Region', 'Channel', 'Units'] })).toMatch(/one column, or two/);
  });

  it('two shaped columns of one name', () => {
    expect(
      refusal({
        group_by: 'Region',
        measures: [
          { column: 'Amount', how: 'sum', as: 'Total' },
          { column: 'Units', how: 'sum', as: 'Total' },
        ],
      })
    ).toMatch(/share a name/);
  });
});
