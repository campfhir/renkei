/**
 * Reading a sheet of an Excel workbook as a table, against workbooks
 * written here with the same library.
 */

import ExcelJS from 'exceljs';
import { readWorkbook, sheetNames } from './workbook';

async function workbook(build: (book: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  build(book);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe('an Excel sheet', () => {
  it('is read with its first row as the column names', async () => {
    const bytes = await workbook((book) => {
      const sheet = book.addWorksheet('Sales');
      sheet.addRow(['Region', 'Total']);
      sheet.addRow(['North', 1200]);
      sheet.addRow(['South', 800]);
    });
    expect(await readWorkbook(bytes)).toEqual({
      ok: true,
      table: {
        columns: ['Region', 'Total'],
        rows: [
          ['North', 1200],
          ['South', 800],
        ],
      },
    });
  });

  it('a date is a day, a formula its last value, a link its text', async () => {
    const bytes = await workbook((book) => {
      const sheet = book.addWorksheet('Mixed');
      sheet.addRow(['When', 'Sum', 'Site']);
      sheet.addRow([
        new Date(Date.UTC(2026, 10, 30)),
        { formula: 'A1+1', result: 42 },
        { text: 'Renkei', hyperlink: 'https://example.test' },
      ]);
    });
    const read = await readWorkbook(bytes);
    expect(read.ok && read.table.rows[0]).toEqual(['2026-11-30', 42, 'Renkei']);
  });

  it('is the sheet named, whatever its letters’ case; else the first visible one', async () => {
    const bytes = await workbook((book) => {
      const hidden = book.addWorksheet('Notes');
      hidden.state = 'hidden';
      hidden.addRow(['x']);
      book.addWorksheet('First').addRows([['A'], [1]]);
      book.addWorksheet('Second').addRows([['B'], [2]]);
    });
    expect(await sheetNames(bytes)).toEqual(['First', 'Second']);
    const first = await readWorkbook(bytes);
    expect(first.ok && first.table.columns).toEqual(['A']);
    const second = await readWorkbook(bytes, 'second');
    expect(second.ok && second.table.columns).toEqual(['B']);
  });

  it('rows and titles above the header that are empty are passed over', async () => {
    const bytes = await workbook((book) => {
      const sheet = book.addWorksheet('Padded');
      sheet.addRow([]);
      sheet.addRow(['Name', 'Amount']);
      sheet.addRow([]);
      sheet.addRow(['Bolt', 3]);
    });
    const read = await readWorkbook(bytes);
    expect(read.ok && read.table).toEqual({ columns: ['Name', 'Amount'], rows: [['Bolt', 3]] });
  });

  it('a sheet that is not there is refused, naming the ones that are', async () => {
    const bytes = await workbook((book) => book.addWorksheet('Sales').addRows([['A'], [1]]));
    expect(await readWorkbook(bytes, 'Returns')).toEqual({
      ok: false,
      message: 'No sheet named "Returns". The workbook\'s sheets are: "Sales".',
    });
  });

  it('a file that is not a workbook, and an empty sheet, say so', async () => {
    expect(await readWorkbook(new TextEncoder().encode('a,b\n1,2'))).toMatchObject({ ok: false });
    const empty = await workbook((book) => void book.addWorksheet('Empty'));
    expect(await readWorkbook(empty)).toEqual({ ok: false, message: 'Sheet "Empty" is empty.' });
  });
});
