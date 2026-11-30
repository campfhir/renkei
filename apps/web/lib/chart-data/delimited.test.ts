/**
 * Reading a table out of separated text: a CSV or TSV file, or what a
 * person pasted into a message.
 */

import { detectSeparator, parseDelimited, tableInText } from './delimited';
import { cellOfText, columnNames, tableText, type DataTable } from './table';

function tableOf(text: string): DataTable {
  const read = parseDelimited(text);
  if (!read.ok) throw new Error(read.message);
  return read.table;
}

describe('a cell of text', () => {
  it('is a number where it writes one, thousands and percent included', () => {
    expect(cellOfText('1,284.50')).toBe(1284.5);
    expect(cellOfText(' -3 ')).toBe(-3);
    expect(cellOfText('12%')).toBe(12);
    expect(cellOfText('.5')).toBe(0.5);
  });

  it('stays text where a number would lose something', () => {
    expect(cellOfText('00123')).toBe('00123');
    expect(cellOfText('2026-11-30')).toBe('2026-11-30');
    expect(cellOfText('1,2,3')).toBe('1,2,3');
  });

  it('is nothing when empty', () => {
    expect(cellOfText('  ')).toBeNull();
  });
});

describe('column names', () => {
  it('an empty one is numbered and a repeated one told apart', () => {
    expect(columnNames(['Region', '', 'Total', 'Total'])).toEqual([
      'Region',
      'Column 2',
      'Total',
      'Total (2)',
    ]);
  });
});

describe('separated text', () => {
  it('is read with its first line as the column names', () => {
    expect(tableOf('Region,Total\nNorth,1200\nSouth,800\n')).toEqual({
      columns: ['Region', 'Total'],
      rows: [
        ['North', 1200],
        ['South', 800],
      ],
    });
  });

  it('finds the separator: tabs, semicolons, bars', () => {
    expect(detectSeparator('a\tb\n1\t2')).toBe('\t');
    expect(detectSeparator('a;b\n1;2')).toBe(';');
    expect(detectSeparator('a|b\n1|2')).toBe('|');
    // A comma inside every field of a tab-separated table does not fool it.
    expect(detectSeparator('Name\tPlace\nAda, L\tLondon, UK')).toBe('\t');
  });

  it('a quoted field holds the separator, a line break and a doubled quote', () => {
    const table = tableOf('Name,Note\n"Lovelace, Ada","said ""hello""\nthen left"\n');
    expect(table.rows).toEqual([['Lovelace, Ada', 'said "hello"\nthen left']]);
  });

  it('a quoted number with thousands is still a number', () => {
    expect(tableOf('Item,Amount\nBolt,"1,250,000"\n').rows[0]).toEqual(['Bolt', 1250000]);
  });

  it('a short row is padded and a blank line passed over', () => {
    expect(tableOf('a,b,c\n1,2\n\n4,5,6\n7,8,9\n').rows).toEqual([
      [1, 2, null],
      [4, 5, 6],
      [7, 8, 9],
    ]);
  });

  it('a Markdown table loses its ruler and its outer bars', () => {
    expect(tableOf('| Region | Total |\n| --- | ---: |\n| North | 1200 |\n')).toEqual({
      columns: ['Region', 'Total'],
      rows: [['North', 1200]],
    });
  });

  it('reads past a byte-order mark and Windows line ends', () => {
    expect(tableOf('\uFEFFa,b\r\n1,2\r\n').columns).toEqual(['a', 'b']);
  });

  it('prose is not a table, and neither is a header alone', () => {
    expect(parseDelimited('Hello there.\nHow are you?')).toMatchObject({ ok: false });
    expect(parseDelimited('a,b\n', ',')).toMatchObject({
      ok: false,
      message: 'The table has a header and no rows under it.',
    });
  });
});

describe('a table in a message', () => {
  it('is found among the words around it', () => {
    const read = tableInText(
      'Can you chart this?\n\nMonth\tOrders\nJan\t31\nFeb\t28\n\nThanks, see you Monday.'
    );
    expect(read).toEqual({
      ok: true,
      table: {
        columns: ['Month', 'Orders'],
        rows: [
          ['Jan', 31],
          ['Feb', 28],
        ],
      },
    });
  });

  it('is the longest one when there are two', () => {
    const read = tableInText('a,b\n1,2\n\nx,y,z\n1,2,3\n4,5,6\n7,8,9');
    expect(read?.ok && read.table.columns).toEqual(['x', 'y', 'z']);
  });

  it('is nothing when the message holds none', () => {
    expect(tableInText('Chart the sales, please.')).toBeNull();
    // One line with a comma in it is a sentence.
    expect(tableInText('Hello, world')).toBeNull();
  });
});

describe('a table as text', () => {
  it('is a header, a ruler and a row per line, bars and backslashes kept apart', () => {
    expect(
      tableText({
        columns: ['Path', 'n'],
        rows: [
          ['a|b\\c', 1],
          [null, 2],
        ],
      })
    ).toBe(['| Path | n |', '| --- | --- |', '| a\\|b\\\\c | 1 |', '|  | 2 |'].join('\n'));
  });
});
