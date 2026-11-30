/**
 * What a chart's source may say, and which files a chart reads.
 */

import { fileKindOf, parseChartSource } from './chart-source';

describe('a chart’s source', () => {
  it('is a file, by id or by name, with a sheet for a workbook', () => {
    expect(parseChartSource({ filename: ' sales.xlsx ', sheet: 'Q4' })).toEqual({
      ok: true,
      source: { kind: 'file', attachmentId: '', filename: 'sales.xlsx', sheet: 'Q4' },
    });
    expect(parseChartSource({ attachmentId: 'abc' })).toMatchObject({
      ok: true,
      source: { kind: 'file', attachmentId: 'abc' },
    });
  });

  it('or the table the person pasted', () => {
    expect(parseChartSource({ pasted: true })).toEqual({ ok: true, source: { kind: 'pasted' } });
  });

  it('names one place: not neither, not both', () => {
    expect(parseChartSource({})).toMatchObject({ ok: false });
    expect(parseChartSource({ pasted: true, filename: 'a.csv' })).toMatchObject({ ok: false });
    expect(parseChartSource('sales.csv')).toMatchObject({ ok: false });
  });
});

describe('which files a chart reads', () => {
  it('separated text by its name or its type', () => {
    expect(fileKindOf('orders.CSV', 'application/octet-stream')).toBe('delimited');
    expect(fileKindOf('orders.tsv', '')).toBe('delimited');
    expect(fileKindOf('export', 'text/csv; charset=utf-8')).toBe('delimited');
  });

  it('an Excel workbook by its name or its type', () => {
    expect(fileKindOf('Budget.xlsx', '')).toBe('workbook');
    expect(
      fileKindOf('budget', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    ).toBe('workbook');
  });

  it('nothing else: a PDF, an old .xls, a picture', () => {
    expect(fileKindOf('report.pdf', 'application/pdf')).toBeNull();
    expect(fileKindOf('old.xls', 'application/vnd.ms-excel')).toBeNull();
    expect(fileKindOf('chart.png', 'image/png')).toBeNull();
  });
});
