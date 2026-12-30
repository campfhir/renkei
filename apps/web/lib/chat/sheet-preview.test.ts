import { randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  MAX_COLUMNS,
  MAX_ROWS,
  MAX_XLSX_ENTRIES,
  MAX_XLSX_UNCOMPRESSED_BYTES,
  assertWorkbookWithinBudget,
  sheetFromCsv,
  sheetFromXlsx,
} from './sheet-preview';

describe('sheetFromCsv', () => {
  it('splits quoted fields, doubled quotes, CRLF and a quoted newline; numbers set right', () => {
    const sheet = sheetFromCsv('\uFEFFname,amount\r\n"Smith, J","1,200.50"\nLee "x",7%\n', 'x.csv');
    expect(sheet.rows).toEqual([
      [{ v: 'name' }, { v: 'amount' }],
      [{ v: 'Smith, J' }, { v: '1,200.50', n: true }],
      [{ v: 'Lee "x"' }, { v: '7%', n: true }],
    ]);
    expect(sheet.sheetCount).toBe(1);
    expect(sheet.widths).toHaveLength(2);
  });

  it('reads only the corner that is drawn', () => {
    const wide = Array.from({ length: MAX_COLUMNS + 5 }, (_, index) => `c${index}`).join(',');
    const csv = Array.from({ length: MAX_ROWS + 5 }, () => wide).join('\n');
    const sheet = sheetFromCsv(csv, 'x.csv');
    expect(sheet.rows).toHaveLength(MAX_ROWS);
    expect(sheet.rows[0]).toHaveLength(MAX_COLUMNS);
  });
});

describe('sheetFromXlsx', () => {
  it('reads the first sheet as a reader would see it: values, bold, numbers, widths', async () => {
    const workbook = new ExcelJS.Workbook();
    const sales = workbook.addWorksheet('Sales');
    sales.getColumn(1).width = 20;
    sales.addRow(['Region', 'Units', 'Total', 'When']).font = { bold: true };
    sales.addRow(['EMEA', 12, { formula: 'B2*2', result: 24 }, new Date('2026-09-30T00:00:00Z')]);
    sales.addRow([{ richText: [{ text: 'bold ' }, { text: 'plain' }] }]);
    workbook.addWorksheet('Notes').addRow(['not drawn']);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());

    const sheet = await sheetFromXlsx(bytes);
    expect(sheet).not.toBeNull();
    expect(sheet!.name).toBe('Sales');
    expect(sheet!.sheetCount).toBe(2);
    expect(sheet!.rows[0][0]).toEqual({ v: 'Region', b: true });
    expect(sheet!.rows[1]).toEqual([
      { v: 'EMEA' },
      { v: '12', n: true },
      { v: '24', n: true },
      { v: '2026-09-30', n: true },
    ]);
    expect(sheet!.rows[2][0]).toEqual({ v: 'bold plain' });
    expect(sheet!.widths[0]).toBe(20);
    expect(sheet!.widths[1]).toBeCloseTo(8.43);
  });

  it('works out a formula never computed (a workbook a script wrote)', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('S').addRow([2, { formula: 'A1*3' }, { formula: 'A1&" units"' }]);
    const sheet = await sheetFromXlsx(new Uint8Array(await workbook.xlsx.writeBuffer()));
    expect(sheet!.rows[0]).toEqual([{ v: '2', n: true }, { v: '6', n: true }, { v: '2 units' }]);
  });

  it('shows the result as it is now, not the one the file last held', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('S').addRow([5, { formula: 'A1*3', result: 6 }]);
    const sheet = await sheetFromXlsx(new Uint8Array(await workbook.xlsx.writeBuffer()));
    expect(sheet!.rows[0][1]).toEqual({ v: '15', n: true });
  });

  it('keeps what the file held for a function it cannot work out', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('S').addRow([{ formula: 'WEBSERVICE("x")', result: 'kept' }]);
    const sheet = await sheetFromXlsx(new Uint8Array(await workbook.xlsx.writeBuffer()));
    expect(sheet!.rows[0][0]).toEqual({ v: 'kept' });
  });
});

describe('workbook decompression budget', () => {
  /**
   * Rewrites the uncompressed size every entry declares, in its local
   * header and in the central directory, leaving the data as it is.
   */
  const declareUncompressedSize = (zip: Uint8Array, size: number) => {
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // jszip writes no archive comment, so the end record is the last 22 bytes.
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    let entry = view.getUint32(end + 16, true);
    for (let i = 0; i < view.getUint16(end + 10, true); i++) {
      expect(view.getUint32(entry, true)).toBe(0x02014b50);
      view.setUint32(entry + 24, size, true);
      view.setUint32(view.getUint32(entry + 42, true) + 22, size, true);
      entry +=
        46 +
        view.getUint16(entry + 28, true) +
        view.getUint16(entry + 30, true) +
        view.getUint16(entry + 32, true);
    }
  };

  const zipOf = async (files: Record<string, string | Buffer>) => {
    const zip = new JSZip();
    for (const [name, data] of Object.entries(files)) zip.file(name, data);
    return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  };

  it('refuses an archive whose entries inflate past the budget together, none of them implausibly', async () => {
    // What the check reads is the size each entry's headers declare, so a
    // bomb is an archive that declares more than it carries. Four entries
    // of 100 KiB that cannot be compressed each claim 60 MiB: about 600 to
    // 1, under the ratio, so it is the 240 MiB they add up to that is refused.
    const claimed = 60 * 1024 * 1024;
    const bomb = await zipOf({
      a: randomBytes(100 * 1024),
      b: randomBytes(100 * 1024),
      c: randomBytes(100 * 1024),
      d: randomBytes(100 * 1024),
    });
    declareUncompressedSize(bomb, claimed);
    expect(4 * claimed).toBeGreaterThan(MAX_XLSX_UNCOMPRESSED_BYTES);
    await expect(assertWorkbookWithinBudget(bomb)).rejects.toThrow(/budget/);
    await expect(sheetFromXlsx(bomb)).rejects.toThrow(/budget/);
  });

  it('lets entries through that stay under the budget together', async () => {
    const fits = await zipOf({ a: randomBytes(100 * 1024), b: randomBytes(100 * 1024) });
    declareUncompressedSize(fits, 60 * 1024 * 1024);
    await expect(assertWorkbookWithinBudget(fits)).resolves.toBeUndefined();
  });

  it('refuses a single entry with an absurd ratio', async () => {
    // Zeros deflate about 1028 to 1 from a few MiB up, so 4 MiB is past
    // both the 1 MiB floor and the ratio, without inflating 32 MiB to show it.
    const one = await zipOf({ 'xl/sheet.xml': Buffer.alloc(4 * 1024 * 1024, 0) });
    await expect(assertWorkbookWithinBudget(one)).rejects.toThrow(/compresses/);
  });

  it('refuses an archive with absurdly many entries', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i <= MAX_XLSX_ENTRIES; i++) files[`f${i}`] = '';
    await expect(assertWorkbookWithinBudget(await zipOf(files))).rejects.toThrow(/entries/);
  });

  it('lets an ordinary workbook through', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('S').addRow([1, 2]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    await expect(assertWorkbookWithinBudget(bytes)).resolves.toBeUndefined();
  });
});
