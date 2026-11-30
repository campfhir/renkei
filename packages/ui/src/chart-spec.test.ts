/**
 * What a chart request must say before it is drawn, and what it is read as.
 */

import {
  chartDataOf,
  followUpQuestion,
  parseChartSpec,
  statTilesOf,
  type ChartSpec,
} from './chart-spec';

const SALES = {
  kind: 'bar',
  title: 'Sales by quarter',
  columns: ['Quarter', 'North', 'South', 'Region lead'],
  rows: [
    ['Q1', 10, 5, 'Ada'],
    ['Q2', 20, null, 'Ada'],
    ['Q3', 30, 15, 'Grace'],
  ],
};

function specOf(input: unknown): ChartSpec {
  const parsed = parseChartSpec(input);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.spec;
}

function refusal(input: unknown): string {
  const parsed = parseChartSpec(input);
  return parsed.ok ? '' : parsed.message;
}

describe('a chart request', () => {
  it('takes the first column as the categories and every column of numbers as a series', () => {
    const spec = specOf(SALES);
    expect(spec.x).toBe('Quarter');
    expect(spec.series).toEqual(['North', 'South']);
  });

  it('draws only the columns it is told to', () => {
    expect(specOf({ ...SALES, series: ['South'] }).series).toEqual(['South']);
  });

  it('reads its rows as categories and values, a gap staying a gap', () => {
    expect(chartDataOf(specOf(SALES))).toEqual({
      categories: ['Q1', 'Q2', 'Q3'],
      series: [
        { name: 'North', values: [10, 20, 30] },
        { name: 'South', values: [5, null, 15] },
      ],
    });
  });

  it('a table needs no categories or series', () => {
    const spec = specOf({ ...SALES, kind: 'table' });
    expect(spec).toMatchObject({ x: '', series: [] });
  });

  it('is named "Chart" when it comes with no title', () => {
    expect(specOf({ ...SALES, title: '  ' }).title).toBe('Chart');
  });
});

describe('a request that cannot be drawn says why', () => {
  it('an unknown kind', () => {
    expect(refusal({ ...SALES, kind: 'pie' })).toMatch(/kind must be one of/);
  });

  it('a row with the wrong number of cells', () => {
    expect(refusal({ ...SALES, rows: [['Q1', 10]] })).toBe(
      'Row 1 must have 4 cells, one per column.'
    );
  });

  it('a series that is not all numbers', () => {
    expect(refusal({ ...SALES, series: ['Region lead'] })).toBe(
      'Column "Region lead" is not all numbers, so it cannot be drawn.'
    );
  });

  it('a series or an x that is no column', () => {
    expect(refusal({ ...SALES, x: 'Month' })).toMatch(/x must name a column/);
    expect(refusal({ ...SALES, series: ['West'] })).toMatch(/series must name value columns/);
  });

  it('no numbers at all', () => {
    expect(refusal({ kind: 'bar', columns: ['A', 'B'], rows: [['x', 'y']] })).toMatch(
      /No column of numbers/
    );
  });

  it('more series than a chart tells apart', () => {
    const columns = ['Month', ...Array.from({ length: 9 }, (_, index) => `S${index + 1}`)];
    const rows = [['Jan', 1, 2, 3, 4, 5, 6, 7, 8, 9]];
    expect(refusal({ kind: 'line', columns, rows })).toMatch(/9 series is more than a chart/);
  });

  it('a share of more parts than read at a glance, or of two wholes', () => {
    const rows = Array.from({ length: 7 }, (_, index) => [`Part ${index}`, index + 1]);
    expect(refusal({ kind: 'share', columns: ['Part', 'Amount'], rows })).toMatch(
      /at most 6 parts/
    );
    expect(refusal({ ...SALES, kind: 'share' })).toMatch(/one whole/);
  });

  it('a donut is one whole too, of at most eight parts', () => {
    const rows = Array.from({ length: 9 }, (_, index) => [`Part ${index}`, index + 1]);
    expect(refusal({ kind: 'donut', columns: ['Part', 'Amount'], rows })).toMatch(
      /at most 8 parts/
    );
    expect(refusal({ ...SALES, kind: 'donut' })).toMatch(/A donut shows one whole/);
    expect(specOf({ ...SALES, kind: 'donut', series: ['North'] }).kind).toBe('donut');
  });

  it('two columns of one name', () => {
    expect(refusal({ ...SALES, columns: ['Q', 'N', 'N', 'L'] })).toMatch(/same name/);
  });
});

describe('headline numbers', () => {
  it('one row gives a tile per value column', () => {
    const spec = specOf({
      kind: 'stats',
      columns: ['Period', 'Revenue', 'Orders'],
      rows: [['2026', 1200, 34]],
    });
    expect(statTilesOf(spec)).toEqual([
      { label: 'Revenue', value: 1200 },
      { label: 'Orders', value: 34 },
    ]);
  });

  it('several rows give a tile per row, named by its category', () => {
    const spec = specOf({ ...SALES, kind: 'stats', series: ['North'] });
    expect(statTilesOf(spec).map((tile) => tile.label)).toEqual(['Q1', 'Q2', 'Q3']);
  });
});

describe('the follow-up question', () => {
  it('names the chart and the category, and the series when there are several', () => {
    const spec = specOf(SALES);
    expect(followUpQuestion(spec, { category: 'Q3', series: 'North', value: 30 })).toBe(
      'In “Sales by quarter”, tell me more about North for Q3.'
    );
    // A point along a line picks the whole category.
    expect(followUpQuestion(spec, { category: 'Q3', series: '', value: 30 })).toBe(
      'In “Sales by quarter”, tell me more about Q3.'
    );
    const one = specOf({ ...SALES, series: ['North'] });
    expect(followUpQuestion(one, { category: 'Q3', series: 'North', value: 30 })).toBe(
      'In “Sales by quarter”, tell me more about Q3.'
    );
  });
});
