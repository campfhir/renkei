import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { renderDocument } from '@renkei/document-render';
import { applyEdits, readOutline, type DocumentOutline, type EditOp } from './index';
import { columnName, parseCell } from './xlsx';

const book = (): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'python-book.xlsx')));
const edit = (bytes: Uint8Array, ops: EditOp[]) => applyEdits('book.xlsx', bytes, ops);
const names = (outline: DocumentOutline) => outline.parts.map((part) => part.label);
const sheet = (outline: DocumentOutline, name: string) => {
  const found = outline.parts.find((candidate) => candidate.label === name);
  if (!found?.grid) throw new Error(`no sheet called ${name}`);
  return { ...found, grid: found.grid };
};
const cell = (outline: DocumentOutline, name: string, reference: string) => {
  const at = parseCell(reference)!;
  return sheet(outline, name).grid.rows[at.row - 1]?.[at.column];
};
const xmlOf = async (bytes: Uint8Array, part: string) =>
  (await JSZip.loadAsync(bytes)).file(part)!.async('string');

describe('cell addresses', () => {
  it('reads A1 and AA10, and nothing that is not a cell', () => {
    expect(parseCell('A1')).toEqual({ row: 1, column: 0 });
    expect(parseCell('AA10')).toEqual({ row: 10, column: 26 });
    expect(parseCell('a1')).toBeNull();
    expect(parseCell('A0')).toBeNull();
    expect(parseCell('XFE1')).toBeNull();
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  });
});

describe('a workbook openpyxl made', () => {
  it('reads as its sheets in tab order, each a grid with formulas as formulas', async () => {
    const outline = await readOutline('book.xlsx', book());
    expect(outline.kind).toBe('workbook');
    expect(names(outline)).toEqual(['Sales', 'Notes & more', 'Summary']);
    const sales = sheet(outline, 'Sales');
    expect(sales.grid.columns.slice(0, 2)).toEqual(['A', 'B']);
    expect(sales.grid.rows.slice(0, 4).map((row) => row.slice(0, 2))).toEqual([
      ['Region', 'Units'],
      ['EMEA', '1200'],
      ['APAC', '900'],
      ['Total', '=SUM(B2:B3)'],
    ]);
    expect(sales.grid.truncated).toBe(false);
    expect(cell(outline, 'Notes & more', 'A2')).toBe('=Sales!B4*2');
  });

  it('writes a number, words, a formula and nothing into cells, styles kept', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    const edited = await edit(book(), [
      { op: 'setText', part: id, field: 'B2', text: '1500' },
      { op: 'setText', part: id, field: 'A1', text: 'Area & <zone>' },
      { op: 'setText', part: id, field: 'C4', text: '=B4/2' },
      { op: 'setText', part: id, field: 'A3', text: '' },
      { op: 'setText', part: id, field: 'E9', text: 'far out' },
    ]);
    expect(edited.summary).toBe('Edited sheet 1');
    const after = await readOutline('book.xlsx', edited.bytes);
    expect(cell(after, 'Sales', 'B2')).toBe('1500');
    expect(cell(after, 'Sales', 'A1')).toBe('Area & <zone>');
    expect(cell(after, 'Sales', 'C4')).toBe('=B4/2');
    expect(cell(after, 'Sales', 'A3')).toBe('');
    expect(cell(after, 'Sales', 'E9')).toBe('far out');
    const xml = await xmlOf(edited.bytes, 'xl/worksheets/sheet1.xml');
    // The header keeps its bold style; the number is a number, not text.
    expect(xml).toMatch(/<c r="A1" s="1" t="inlineStr">/);
    expect(xml).toMatch(/<c r="B2"[^>]*><v>1500<\/v><\/c>/);
    expect(await xmlOf(edited.bytes, 'xl/workbook.xml')).toContain('fullCalcOnLoad="1"');
  });

  it('renames a sheet, and the formulas and names that read it follow', async () => {
    const before = await readOutline('book.xlsx', book());
    const edited = await edit(book(), [
      { op: 'rename', part: sheet(before, 'Sales').id, name: 'Q4 Sales' },
    ]);
    expect(names(edited.outline)).toEqual(['Q4 Sales', 'Notes & more', 'Summary']);
    expect(cell(edited.outline, 'Notes & more', 'A2')).toBe("='Q4 Sales'!B4*2");
    expect(cell(edited.outline, 'Summary', 'A1')).toBe("='Notes & more'!A2+'Q4 Sales'!B2");
    expect(await xmlOf(edited.bytes, 'xl/workbook.xml')).toContain("'Q4 Sales'!$B$4");
    // The sheet is the same sheet: its id did not change.
    expect(sheet(edited.outline, 'Q4 Sales').id).toBe(sheet(before, 'Sales').id);
  });

  it('refuses a name Excel would not take', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    for (const name of ['summary', 'a/b', 'x'.repeat(32), "'quoted"]) {
      await expect(edit(book(), [{ op: 'rename', part: id, name }])).rejects.toMatchObject({
        code: 'INVALID',
      });
    }
  });

  it('moves a sheet, and the tab the workbook opens on stays the same sheet', async () => {
    const before = await readOutline('book.xlsx', book());
    const moved = await edit(book(), [{ op: 'move', part: sheet(before, 'Summary').id, to: 0 }]);
    expect(names(moved.outline)).toEqual(['Summary', 'Sales', 'Notes & more']);
    // It opened on the second tab, Notes & more, which is now the third.
    expect(await xmlOf(moved.bytes, 'xl/workbook.xml')).toMatch(/activeTab="2"/);
  });

  it('adds an empty sheet and removes one, but never the last', async () => {
    const before = await readOutline('book.xlsx', book());
    const edited = await edit(book(), [
      { op: 'add', after: sheet(before, 'Sales').id },
      { op: 'remove', part: sheet(before, 'Summary').id },
    ]);
    expect(names(edited.outline)).toEqual(['Sales', 'Sheet4', 'Notes & more']);
    expect(edited.moved).toEqual({ [sheet(before, 'Summary').id]: null });
    const one = await edit(edited.bytes, [
      { op: 'remove', part: sheet(edited.outline, 'Sheet4').id },
      { op: 'remove', part: sheet(edited.outline, 'Notes & more').id },
    ]);
    await expect(
      edit(one.bytes, [{ op: 'remove', part: sheet(one.outline, 'Sales').id }])
    ).rejects.toThrow('at least one sheet');
    const filled = await edit(edited.bytes, [
      { op: 'setText', part: sheet(edited.outline, 'Sheet4').id, field: 'A1', text: 'hello' },
    ]);
    expect(cell(filled.outline, 'Sheet4', 'A1')).toBe('hello');
  });

  it('refuses what a workbook does not take', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = before.parts[0].id;
    await expect(
      edit(book(), [{ op: 'setText', part: id, field: 'nope', text: 'x' }])
    ).rejects.toMatchObject({ code: 'NO_SUCH_TARGET' });
    await expect(edit(book(), [{ op: 'duplicate', part: id }])).rejects.toMatchObject({
      code: 'UNSUPPORTED',
    });
  });
});

describe('a workbook the chat’s own renderer made', () => {
  it('reads and takes the same changes', async () => {
    const rendered = await renderDocument(
      'xlsx',
      'q4.xlsx',
      JSON.stringify({
        sheets: [
          {
            name: 'Sales',
            rows: [
              ['Region', 'Units'],
              ['EMEA', 1200],
            ],
          },
        ],
      })
    );
    const bytes = new Uint8Array(rendered.bytes);
    const before = await readOutline('q4.xlsx', bytes);
    expect(cell(before, 'Sales', 'B2')).toBe('1200');
    expect(cell(before, 'Sales', 'A1')).toBe('Region');
    const edited = await edit(bytes, [
      { op: 'setText', part: before.parts[0].id, field: 'B2', text: '1300' },
      { op: 'rename', part: before.parts[0].id, name: 'Units sold' },
    ]);
    const after = await readOutline('q4.xlsx', edited.bytes);
    expect(names(after)).toEqual(['Units sold']);
    expect(cell(after, 'Units sold', 'B2')).toBe('1300');
  });
});

describe('a workbook a script wrote, never calculated', () => {
  const charts = (): Uint8Array =>
    new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'python-charts.xlsx')));
  const shown = (outline: DocumentOutline, name: string, reference: string) => {
    const at = parseCell(reference)!;
    return sheet(outline, name).grid.values?.[at.row - 1]?.[at.column];
  };

  it('shows what each formula comes to, under the cell’s format, and keeps the formula to edit', async () => {
    const outline = await readOutline('book.xlsx', charts());
    expect(cell(outline, 'Sales', 'D2')).toBe('=B2*C2');
    expect(shown(outline, 'Sales', 'D2')).toBe('$30.00');
    expect(shown(outline, 'Sales', 'B5')).toBe('24');
    expect(shown(outline, 'Sales', 'D5')).toBe('$96.00');
    expect(shown(outline, 'Sales', 'E2')).toBe('31.3%');
    expect(shown(outline, 'Sales', 'E5')).toBe('100.0%');
    // A name, a lookup, a day, another sheet.
    expect(shown(outline, 'Sales', 'B7')).toBe('19.20');
    expect(shown(outline, 'Sales', 'B8')).toBe('South');
    expect(shown(outline, 'Sales', 'B9')).toBe('2026-02-04');
    expect(shown(outline, 'Rates', 'B2')).toBe('96');
    // What is not a formula shows as it is; an empty cell shows nothing.
    expect(shown(outline, 'Sales', 'A2')).toBe('North');
    expect(shown(outline, 'Sales', 'C5')).toBe('');
    // A function this does not know is an error in the cell, with its formula kept.
    expect(shown(outline, 'Sales', 'B10')).toBe('#NAME?');
    expect(cell(outline, 'Sales', 'B10')).toBe('=WEBSERVICE("x")');
  });

  it('a changed cell changes every result that reads it', async () => {
    const before = await readOutline('book.xlsx', charts());
    const edited = await edit(charts(), [
      { op: 'setText', part: sheet(before, 'Sales').id, field: 'B2', text: '20' },
    ]);
    expect(shown(edited.outline, 'Sales', 'D2')).toBe('$50.00');
    expect(shown(edited.outline, 'Sales', 'D5')).toBe('$116.00');
    expect(shown(edited.outline, 'Rates', 'B2')).toBe('116');
    // The file holds the formula still, and beside it what it now comes to.
    const xml = await xmlOf(edited.bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<f>B2*C2</f><v>50</v>');
    expect(xml).toContain('<f>SUM(D2:D4)</f><v>116</v>');
    expect(xml).toMatch(/<c r="B8"[^>]*t="str"[^>]*><f>[^<]+<\/f><v>North<\/v>/);
    // What it cannot work out gets no result, never a wrong one.
    expect(xml).toMatch(/<c r="B10"[^>]*><f>WEBSERVICE[^<]*<\/f><\/c>/);
    expect(await xmlOf(edited.bytes, 'xl/worksheets/sheet2.xml')).toContain('<v>116</v>');
  });

  it('reads the sheet’s charts as the figures they draw', async () => {
    const outline = await readOutline('book.xlsx', charts());
    const [bar, line, pie, scatter] = sheet(outline, 'Sales').charts ?? [];
    expect(bar).toEqual({
      title: 'Revenue by region',
      kind: 'bar',
      type: 'Bar',
      at: { row: 2, column: 6, rows: 14, columns: 9 },
      categories: ['North', 'South', 'West'],
      series: [{ name: 'Revenue', values: [30, 36, 30] }],
    });
    expect(line.kind).toBe('line');
    expect(line.series.map((series) => series.name)).toEqual(['Units', 'Price']);
    expect(line.series[1].values).toEqual([2.5, 4, 10]);
    // No title of its own: its one series names it.
    expect(pie).toMatchObject({ title: 'Share', kind: 'donut', type: 'Pie' });
    expect(pie.series[0].values[0]).toBeCloseTo(0.3125);
    // A kind that is not drawn is still named.
    expect(scatter).toMatchObject({ title: 'Price against units', kind: null, type: 'Scatter' });
    expect(sheet(outline, 'Rates').charts).toEqual([]);
    // The grid reaches under the charts, so each has cells to sit on.
    expect(line.at).toMatchObject({ row: 18, column: 6 });
    expect(sheet(outline, 'Sales').grid.rows.length).toBeGreaterThanOrEqual(64);
    expect(sheet(outline, 'Sales').grid.columns).toContain('P');
  });

  it('a chart follows the cells it is drawn from, and stays in the file', async () => {
    const before = await readOutline('book.xlsx', charts());
    const edited = await edit(charts(), [
      { op: 'setText', part: sheet(before, 'Sales').id, field: 'B4', text: '5' },
      { op: 'setText', part: sheet(before, 'Sales').id, field: 'A4', text: 'East' },
    ]);
    const bar = sheet(edited.outline, 'Sales').charts?.[0];
    expect(bar?.categories).toEqual(['North', 'South', 'East']);
    expect(bar?.series[0].values).toEqual([30, 36, 50]);
    const zip = await JSZip.loadAsync(edited.bytes);
    expect(Object.keys(zip.files).filter((name) => name.startsWith('xl/charts/'))).toHaveLength(4);
  });
});

describe('rows and columns put in, taken out and sized', () => {
  const charts = (): Uint8Array =>
    new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'python-charts.xlsx')));
  const shown = (outline: DocumentOutline, name: string, reference: string) => {
    const at = parseCell(reference)!;
    return sheet(outline, name).grid.values?.[at.row - 1]?.[at.column];
  };
  /** The workbook with one of its parts rewritten. */
  const rewritten = async (bytes: Uint8Array, part: string, change: (xml: string) => string) => {
    const zip = await JSZip.loadAsync(bytes);
    zip.file(part, change(await zip.file(part)!.async('string')));
    return zip.generateAsync({ type: 'uint8array' });
  };

  it('a row put in moves what is under it, and every formula that reads it follows', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    const edited = await edit(book(), [{ op: 'insertRows', part: id, at: 3, count: 1 }]);
    expect(
      sheet(edited.outline, 'Sales')
        .grid.rows.slice(0, 5)
        .map((row) => row.slice(0, 2))
    ).toEqual([
      ['Region', 'Units'],
      ['EMEA', '1200'],
      ['', ''],
      ['APAC', '900'],
      ['Total', '=SUM(B2:B4)'],
    ]);
    expect(cell(edited.outline, 'Notes & more', 'A2')).toBe('=Sales!B5*2');
    expect(edited.summary).toBe('Added a row to sheet 1');
    // The file reads the same when opened again.
    expect(await readOutline('book.xlsx', edited.bytes)).toEqual(edited.outline);
  });

  it('a row taken out shortens what summed it, and a formula that read only it says #REF!', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    const edited = await edit(book(), [
      { op: 'setText', part: id, field: 'C1', text: '=B3+1' },
      { op: 'removeRows', part: id, at: 3, count: 1 },
    ]);
    expect(cell(edited.outline, 'Sales', 'B3')).toBe('=SUM(B2:B2)');
    expect(cell(edited.outline, 'Sales', 'C1')).toBe('=#REF!+1');
    expect(cell(edited.outline, 'Notes & more', 'A2')).toBe('=Sales!B3*2');
  });

  it('columns move the same way', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    const wider = await edit(book(), [{ op: 'insertColumns', part: id, at: 1, count: 2 }]);
    expect(sheet(wider.outline, 'Sales').grid.rows[3].slice(0, 4)).toEqual([
      '',
      '',
      'Total',
      '=SUM(D2:D3)',
    ]);
    expect(cell(wider.outline, 'Notes & more', 'A2')).toBe('=Sales!D4*2');
    const back = await edit(wider.bytes, [{ op: 'removeColumns', part: id, at: 1, count: 2 }]);
    expect(back.outline).toEqual(before);
  });

  it('a chart moves with the cells it sits on and still draws the cells it drew', async () => {
    const before = await readOutline('book.xlsx', charts());
    const sales = sheet(before, 'Sales');
    const edited = await edit(charts(), [
      { op: 'insertRows', part: sales.id, at: 1, count: 2 },
      { op: 'insertColumns', part: sales.id, at: 1, count: 1 },
    ]);
    const now = sheet(edited.outline, 'Sales');
    expect(now.charts?.[0]).toMatchObject({
      at: { row: 4, column: 7, rows: 14, columns: 9 },
      categories: ['North', 'South', 'West'],
      series: [{ name: 'Revenue', values: [30, 36, 30] }],
    });
    // What each formula comes to is what it came to, a place along.
    expect(shown(edited.outline, 'Sales', 'E4')).toBe('$30.00');
    expect(shown(edited.outline, 'Sales', 'C9')).toBe('19.20');
    expect(shown(edited.outline, 'Rates', 'B2')).toBe(shown(before, 'Rates', 'B2'));
  });

  it('a formula written once for a range is written out for each cell first', async () => {
    const shared = await rewritten(charts(), 'xl/worksheets/sheet1.xml', (xml) =>
      xml
        .replace('<f>B2*C2</f>', '<f t="shared" si="0" ref="D2:D4">B2*C2</f>')
        .replace('<f>B3*C3</f>', '<f t="shared" si="0"/>')
        .replace('<f>B4*C4</f>', '<f t="shared" si="0"/>')
    );
    const id = sheet(await readOutline('book.xlsx', shared), 'Sales').id;
    const edited = await edit(shared, [{ op: 'insertRows', part: id, at: 3, count: 1 }]);
    expect(['D2', 'D4', 'D5'].map((at) => cell(edited.outline, 'Sales', at))).toEqual([
      '=B2*C2',
      '=B4*C4',
      '=B5*C5',
    ]);
    expect(await xmlOf(edited.bytes, 'xl/worksheets/sheet1.xml')).not.toContain('t="shared"');
  });

  it('merged cells follow, and a merge down to one cell is one cell again', async () => {
    const merged = await rewritten(charts(), 'xl/worksheets/sheet1.xml', (xml) =>
      xml.replace(
        '</sheetData>',
        '</sheetData><mergeCells count="2"><mergeCell ref="A12:C13"/><mergeCell ref="A15:A16"/></mergeCells>'
      )
    );
    const id = sheet(await readOutline('book.xlsx', merged), 'Sales').id;
    const edited = await edit(merged, [{ op: 'removeRows', part: id, at: 13, count: 3 }]);
    const xml = await xmlOf(edited.bytes, 'xl/worksheets/sheet1.xml');
    expect(xml).toContain('<mergeCells count="1"><mergeCell ref="A12:C12"/></mergeCells>');
  });

  it('a sheet with an Excel table is not changed this way, and says why', async () => {
    const tabled = await rewritten(charts(), 'xl/worksheets/sheet1.xml', (xml) =>
      xml.replace(
        '</worksheet>',
        '<tableParts count="1"><tablePart r:id="rId9"/></tableParts></worksheet>'
      )
    );
    const id = sheet(await readOutline('book.xlsx', tabled), 'Sales').id;
    await expect(
      edit(tabled, [{ op: 'insertRows', part: id, at: 2, count: 1 }])
    ).rejects.toMatchObject({ code: 'UNSUPPORTED', message: expect.stringContaining('table') });
  });

  it('a column is given a width, which moves with it', async () => {
    const before = await readOutline('book.xlsx', book());
    const id = sheet(before, 'Sales').id;
    const sized = await edit(book(), [{ op: 'setColumnWidth', part: id, column: 2, width: 180 }]);
    expect(sheet(sized.outline, 'Sales').grid.widths?.slice(0, 3)).toEqual([null, 180, null]);
    expect(await xmlOf(sized.bytes, 'xl/worksheets/sheet1.xml')).toMatch(
      /<cols><col min="2" max="2" width="25" customWidth="1"\/><\/cols><sheetData>/
    );
    const moved = await edit(sized.bytes, [{ op: 'insertColumns', part: id, at: 1, count: 1 }]);
    expect(sheet(moved.outline, 'Sales').grid.widths?.slice(0, 3)).toEqual([null, null, 180]);
  });
});
