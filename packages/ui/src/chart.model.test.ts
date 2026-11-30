/**
 * What a chart works out before anything is drawn: the numbers on its
 * axis, how they are written, and where its marks sit.
 */

import {
  MARK_GAP,
  MAX_BAR,
  areaPathOf,
  axisIsCompact,
  barMarks,
  donutArcs,
  formatNumber,
  formatShare,
  labelEvery,
  lineRuns,
  nearestCategory,
  niceTicks,
  pathOf,
  shareParts,
  toggleSeries,
  valueExtent,
  type ChartData,
} from './chart.model';

const NONE: ReadonlySet<number> = new Set();

const SALES: ChartData = {
  categories: ['Q1', 'Q2', 'Q3'],
  series: [
    { name: 'North', values: [10, 20, 30] },
    { name: 'South', values: [5, null, 15] },
  ],
};

describe('numbers', () => {
  it('are written in full, with thousands apart', () => {
    expect(formatNumber(1284)).toBe('1,284');
    expect(formatNumber(0.125)).toBe('0.13');
  });

  it('are shortened when asked: thousands as K, millions as M', () => {
    expect(formatNumber(12_900, true)).toBe('12.9K');
    expect(formatNumber(4_200_000, true)).toBe('4.2M');
  });

  it('an axis shortens its numbers once it reaches ten thousand', () => {
    expect(axisIsCompact([0, 2000, 4000])).toBe(false);
    expect(axisIsCompact([0, 5000, 10_000])).toBe(true);
  });
});

describe('the value axis', () => {
  it('names round numbers that cover the data', () => {
    expect(niceTicks(0, 30)).toEqual([0, 10, 20, 30]);
    expect(niceTicks(0, 87)).toEqual([0, 50, 100]);
    expect(niceTicks(0, 1284)).toEqual([0, 500, 1000, 1500]);
  });

  it('goes below zero when the data does', () => {
    expect(niceTicks(-12, 30)).toEqual([-20, 0, 20, 40]);
  });

  it('keeps fractions exact', () => {
    expect(niceTicks(0, 0.3)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('a single value still gets an axis, from zero', () => {
    expect(niceTicks(40, 40)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
  });

  it('bars are measured from zero; a line only spans its own values', () => {
    expect(valueExtent(SALES, NONE, { fromZero: true })).toEqual({ min: 0, max: 30 });
    expect(valueExtent(SALES, NONE)).toEqual({ min: 5, max: 30 });
  });

  it('a stack is as tall as its category’s total', () => {
    expect(valueExtent(SALES, NONE, { stacked: true })).toEqual({ min: 0, max: 45 });
  });

  it('a hidden series no longer stretches the axis', () => {
    expect(valueExtent(SALES, new Set([0]), { fromZero: true })).toEqual({ min: 0, max: 15 });
  });
});

describe('bars', () => {
  const size = { width: 300, height: 100 };
  const ticks = [0, 10, 20, 30];

  it('stand side by side in their category, growing from zero', () => {
    const marks = barMarks(SALES, NONE, ticks, size);
    // Five bars: South has no value in Q2.
    expect(marks).toHaveLength(5);
    const [north, south] = marks;
    expect(north).toMatchObject({ series: 0, category: 0, value: 10, width: MAX_BAR });
    // A third of the way up a 100px plot, measured from the top.
    expect(north.y).toBeCloseTo(66.67, 1);
    expect(north.y + north.height).toBeCloseTo(100, 5);
    // The surface shows between the two.
    expect(south.x - (north.x + north.width)).toBeCloseTo(MARK_GAP, 5);
  });

  it('are never thicker than the cap, however few there are', () => {
    const one: ChartData = { categories: ['All'], series: [{ name: 'Total', values: [7] }] };
    expect(barMarks(one, NONE, [0, 5, 10], size)[0].width).toBe(MAX_BAR);
  });

  it('a hidden series leaves no hole: the rest are centred again', () => {
    const marks = barMarks(SALES, new Set([1]), ticks, size);
    expect(marks.map((mark) => mark.series)).toEqual([0, 0, 0]);
    expect(marks[0].x + marks[0].width / 2).toBeCloseTo(50, 5);
  });

  it('stacked, each sits on the one before, and only the top is the free end', () => {
    const marks = barMarks(SALES, NONE, [0, 15, 30, 45], size, true);
    const q1 = marks.filter((mark) => mark.category === 0);
    expect(q1.map((mark) => mark.end)).toEqual([false, true]);
    const [lower, upper] = q1;
    // The upper segment ends a gap above the lower one.
    expect(lower.y - (upper.y + upper.height)).toBeCloseTo(MARK_GAP, 5);
    // And the stack reaches its total: 15 of 45 is a third of the plot.
    expect(upper.y).toBeCloseTo(100 - 100 / 3, 1);
  });

  it('a value below zero hangs under the zero line', () => {
    const loss: ChartData = { categories: ['A'], series: [{ name: 'Net', values: [-10] }] };
    const [mark] = barMarks(loss, NONE, [-10, 0, 10], size);
    expect(mark.y).toBeCloseTo(50, 5);
    expect(mark.height).toBeCloseTo(50, 5);
  });
});

describe('lines', () => {
  const size = { width: 200, height: 100 };

  it('run from edge to edge, one point per category', () => {
    const [run] = lineRuns(SALES.series[0], [0, 10, 20, 30], size);
    expect(run.map((point) => point.x)).toEqual([0, 100, 200]);
    expect(pathOf(run)).toBe('M0 66.7 L100 33.3 L200 0');
  });

  it('a missing value breaks the line instead of being drawn as zero', () => {
    const runs = lineRuns(SALES.series[1], [0, 10, 20, 30], size);
    expect(runs.map((run) => run.map((point) => point.category))).toEqual([[0], [2]]);
  });

  it('the wash under a line closes down to the baseline', () => {
    const [run] = lineRuns(SALES.series[0], [0, 10, 20, 30], size);
    expect(areaPathOf(run, 100)).toBe('M0 66.7 L100 33.3 L200 0 L200 100 L0 100 Z');
  });

  it('the pointer finds the nearest category, never one off the ends', () => {
    expect(nearestCategory(0, 3, 200)).toBe(0);
    expect(nearestCategory(60, 3, 200)).toBe(1);
    expect(nearestCategory(500, 3, 200)).toBe(2);
    expect(nearestCategory(-20, 3, 200)).toBe(0);
  });
});

describe('the category axis', () => {
  it('names every category when they fit', () => {
    expect(labelEvery(['Q1', 'Q2', 'Q3'], 300)).toBe(1);
  });

  it('thins the labels in round steps when they would touch', () => {
    const days = Array.from({ length: 90 }, (_, index) => `2026-01-${index + 1}`);
    expect(labelEvery(days, 400)).toBe(20);
  });
});

describe('parts of a whole', () => {
  it('each part has its share, and keeps its place for its colour', () => {
    const parts = shareParts([
      { name: 'Web', value: 60 },
      { name: 'Returned', value: 0 },
      { name: 'Store', value: 40 },
    ]);
    expect(parts.map((part) => [part.name, part.share, part.index])).toEqual([
      ['Web', 0.6, 0],
      ['Store', 0.4, 2],
    ]);
  });

  it('a share is a whole percentage, and a sliver says it is one', () => {
    expect(formatShare(0.456)).toBe('46%');
    expect(formatShare(0.004)).toBe('<1%');
  });
});

describe('a donut', () => {
  const parts = [
    { name: 'Web', value: 50 },
    { name: 'Store', value: 25 },
    { name: 'Phone', value: 25 },
  ];

  it('gives each part a segment, clockwise from the top in the order given', () => {
    const arcs = donutArcs(parts, 100, 60);
    expect(arcs.map((arc) => [arc.name, arc.share])).toEqual([
      ['Web', 0.5],
      ['Store', 0.25],
      ['Phone', 0.25],
    ]);
    // The first starts just right of the top of the outer circle.
    expect(arcs[0].path).toMatch(/^M1\.2 -100 A100 100 0 0 1 /);
  });

  it('leaves the surface showing between neighbours', () => {
    const [web, store] = donutArcs(parts, 100, 60);
    // Web ends short of the bottom; Store starts past it.
    const endOfWeb = /A100 100 0 0 1 (-?[\d.]+) (-?[\d.]+)/.exec(web.path);
    const startOfStore = /^M(-?[\d.]+) (-?[\d.]+)/.exec(store.path);
    expect(Number(endOfWeb?.[1])).toBeGreaterThan(0);
    expect(Number(startOfStore?.[1])).toBeLessThan(0);
  });

  it('a part over half the whole takes the long way round', () => {
    const [big] = donutArcs(
      [
        { name: 'Most', value: 80 },
        { name: 'Rest', value: 20 },
      ],
      100,
      60
    );
    expect(big.path).toContain('A100 100 0 1 1');
  });

  it('one part alone is the whole ring; a part at zero is not drawn', () => {
    const arcs = donutArcs(
      [
        { name: 'All', value: 7 },
        { name: 'None', value: 0 },
      ],
      100,
      60
    );
    expect(arcs).toHaveLength(1);
    expect(arcs[0].path.match(/M/g)).toHaveLength(2);
  });
});

describe('the legend', () => {
  it('a press hides a series and another shows it again', () => {
    const hidden = toggleSeries(NONE, 1, 3);
    expect([...hidden]).toEqual([1]);
    expect([...toggleSeries(hidden, 1, 3)]).toEqual([]);
  });

  it('the last series showing cannot be hidden', () => {
    expect([...toggleSeries(new Set([0]), 1, 2)]).toEqual([0]);
  });
});
