/**
 * The arithmetic of a chart, with nothing drawn: what the data is, which
 * numbers the value axis names, how a number is written, and where each
 * bar and each point of a line sits in a plot of a given size. The
 * components (chart.tsx) draw what these answer.
 *
 * One value axis, always: two measures of different scale are two charts.
 */

/** A cell with no number in it (a gap in a line, no bar). */
export type ChartValue = number | null;

export interface ChartSeries {
  name: string;
  /** One value per category, in the categories' order. */
  values: ChartValue[];
}

export interface ChartData {
  categories: string[];
  series: ChartSeries[];
}

/** The most series a chart colours apart; past it the tail belongs in "Other" or a table. */
export const MAX_SERIES = 8;

// ── Numbers ──────────────────────────────────────────────────────────────

const FULL = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const COMPACT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** A number as a person reads it: 1,284 in full, or 12.9K when `compact`. */
export function formatNumber(value: number, compact = false): string {
  if (!Number.isFinite(value)) return '';
  return compact ? COMPACT.format(value) : FULL.format(value);
}

/** An axis writes its numbers one way: compact once it reaches ten thousand. */
export function axisIsCompact(ticks: readonly number[]): boolean {
  return ticks.some((tick) => Math.abs(tick) >= 10_000);
}

// ── The value axis ───────────────────────────────────────────────────────

/** The step between ticks: 1, 2 or 5 times a power of ten. */
function niceStep(span: number, target: number): number {
  const rough = span / Math.max(1, target);
  const power = 10 ** Math.floor(Math.log10(rough));
  const leading = rough / power;
  if (leading <= 1) return power;
  if (leading <= 2) return 2 * power;
  if (leading <= 5) return 5 * power;
  return 10 * power;
}

/**
 * The round numbers a value axis names, covering `min` to `max`. The
 * first and last are the axis's own ends, so every mark falls inside.
 */
export function niceTicks(min: number, max: number, target = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    // One value alone: an axis from zero to it (or around it, at zero).
    if (min === 0) return [0, 1];
    return min > 0 ? niceTicks(0, max, target) : niceTicks(min, 0, target);
  }
  const step = niceStep(max - min, target);
  const first = Math.floor(min / step) * step;
  const last = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  // Counted, not added up: 0.1 + 0.2 is not 0.3.
  const count = Math.round((last - first) / step);
  for (let index = 0; index <= count; index += 1) {
    ticks.push(Number((first + index * step).toPrecision(12)));
  }
  return ticks;
}

/**
 * The least and the most the value axis has to hold. Bars and areas grow
 * from zero, so zero is always in; a stack holds each category's total.
 */
export function valueExtent(
  data: ChartData,
  hidden: ReadonlySet<number>,
  options: { stacked?: boolean; fromZero?: boolean } = {}
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  const take = (value: number) => {
    if (value < min) min = value;
    if (value > max) max = value;
  };
  if (options.stacked) {
    data.categories.forEach((_, category) => {
      let up = 0;
      let down = 0;
      data.series.forEach((series, index) => {
        const value = series.values[category];
        if (hidden.has(index) || typeof value !== 'number') return;
        if (value >= 0) up += value;
        else down += value;
      });
      take(up);
      take(down);
    });
  } else {
    data.series.forEach((series, index) => {
      if (hidden.has(index)) return;
      for (const value of series.values) if (typeof value === 'number') take(value);
    });
  }
  if (min === Infinity) return { min: 0, max: 1 };
  if (options.stacked || options.fromZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  return { min, max };
}

/** Where a value sits between the axis's ends, as a fraction from the low end. */
export function fractionOf(value: number, ticks: readonly number[]): number {
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  return high === low ? 0 : (value - low) / (high - low);
}

// ── Bars ─────────────────────────────────────────────────────────────────

/** The thickest a bar is drawn; what is left of its slot is air. */
export const MAX_BAR = 24;
/** The surface showing between two marks that touch. */
export const MARK_GAP = 2;

export interface BarMark {
  series: number;
  category: number;
  value: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether this is the mark's free end (the one drawn rounded): the top of a stack. */
  end: boolean;
}

export interface PlotSize {
  width: number;
  height: number;
}

/**
 * Every bar of a column chart, in a plot `size` big whose top-left is
 * (0, 0). Side by side within a category, or one on another when
 * `stacked`; a hidden series leaves no gap behind.
 */
export function barMarks(
  data: ChartData,
  hidden: ReadonlySet<number>,
  ticks: readonly number[],
  size: PlotSize,
  stacked = false
): BarMark[] {
  const shown = data.series.map((_, index) => index).filter((index) => !hidden.has(index));
  const slot = data.categories.length > 0 ? size.width / data.categories.length : size.width;
  const yOf = (value: number) => size.height * (1 - fractionOf(value, ticks));
  const marks: BarMark[] = [];

  data.categories.forEach((_, category) => {
    const middle = slot * (category + 0.5);
    if (stacked) {
      const width = Math.max(1, Math.min(MAX_BAR, slot * 0.7));
      let up = 0;
      let down = 0;
      const column: BarMark[] = [];
      for (const series of shown) {
        const value = data.series[series].values[category];
        if (typeof value !== 'number' || value === 0) continue;
        const from = value > 0 ? up : down;
        const to = from + value;
        if (value > 0) up = to;
        else down = to;
        const top = Math.min(yOf(from), yOf(to));
        const height = Math.abs(yOf(from) - yOf(to));
        column.push({
          series,
          category,
          value,
          x: middle - width / 2,
          y: top,
          width,
          // The gap is taken off the segment's inner edge, so stacks stay the right height.
          height: Math.max(0, height - (from === 0 ? 0 : MARK_GAP)),
          end: false,
        });
        const mark = column[column.length - 1];
        if (from !== 0 && value < 0) mark.y += MARK_GAP;
      }
      // The outermost segment each way carries the rounded end.
      const top = column.filter((mark) => mark.value > 0).pop();
      const bottom = column.filter((mark) => mark.value < 0).pop();
      if (top) top.end = true;
      if (bottom) bottom.end = true;
      marks.push(...column);
      return;
    }
    const count = Math.max(1, shown.length);
    const room = slot * 0.8;
    const width = Math.max(1, Math.min(MAX_BAR, (room - MARK_GAP * (count - 1)) / count));
    const group = width * count + MARK_GAP * (count - 1);
    shown.forEach((series, position) => {
      const value = data.series[series].values[category];
      if (typeof value !== 'number') return;
      const zero = yOf(0);
      const at = yOf(value);
      marks.push({
        series,
        category,
        value,
        x: middle - group / 2 + position * (width + MARK_GAP),
        y: Math.min(zero, at),
        width,
        height: Math.abs(zero - at),
        end: true,
      });
    });
  });
  return marks;
}

// ── Lines ────────────────────────────────────────────────────────────────

export interface LinePoint {
  category: number;
  value: number;
  x: number;
  y: number;
}

/** Where category `index` of `count` sits along a line chart's width: the first and last at the edges. */
export function lineX(index: number, count: number, width: number): number {
  return count <= 1 ? width / 2 : (width * index) / (count - 1);
}

/**
 * A series as the runs of points a line joins: a missing value ends one
 * run and the next number starts another, so a gap is shown as a gap.
 */
export function lineRuns(
  series: ChartSeries,
  ticks: readonly number[],
  size: PlotSize
): LinePoint[][] {
  const runs: LinePoint[][] = [];
  let run: LinePoint[] = [];
  series.values.forEach((value, category) => {
    if (typeof value !== 'number') {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push({
      category,
      value,
      x: lineX(category, series.values.length, size.width),
      y: size.height * (1 - fractionOf(value, ticks)),
    });
  });
  if (run.length > 0) runs.push(run);
  return runs;
}

/** An SVG path through a run's points. */
export function pathOf(points: readonly LinePoint[]): string {
  return points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${round(point.x)} ${round(point.y)}`)
    .join(' ');
}

/** The same run closed down to `baseline`, for the wash under a line. */
export function areaPathOf(points: readonly LinePoint[], baseline: number): string {
  if (points.length === 0) return '';
  const first = points[0];
  const last = points[points.length - 1];
  return `${pathOf(points)} L${round(last.x)} ${round(baseline)} L${round(first.x)} ${round(baseline)} Z`;
}

/** The category nearest a pointer at `x` in a line chart `width` wide. */
export function nearestCategory(x: number, count: number, width: number): number {
  if (count <= 1 || width <= 0) return 0;
  const index = Math.round((x / width) * (count - 1));
  return Math.max(0, Math.min(count - 1, index));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

// ── The category axis ────────────────────────────────────────────────────

/** Roughly how wide a label is drawn at the axis's text size. */
const LABEL_CHAR_WIDTH = 6.5;

/**
 * Which categories the axis names so no two labels touch: every one when
 * they fit, else every second, fifth, tenth… always including the first.
 */
export function labelEvery(categories: readonly string[], width: number): number {
  if (categories.length === 0 || width <= 0) return 1;
  const longest = categories.reduce((most, name) => Math.max(most, name.length), 0);
  const needed = longest * LABEL_CHAR_WIDTH + 12;
  const fits = Math.max(1, Math.floor(width / needed));
  const every = Math.ceil(categories.length / fits);
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (step >= every) return step;
  return every;
}

// ── Parts of a whole ─────────────────────────────────────────────────────

export interface SharePart {
  name: string;
  value: number;
  /** The part's share of the whole, 0 to 1. */
  share: number;
  /** Its place among the parts given, which is the colour it keeps. */
  index: number;
}

/** The parts of one whole, each with its share; a part at zero or below is left out. */
export function shareParts(parts: readonly { name: string; value: ChartValue }[]): SharePart[] {
  const positive = parts
    .map((part, index) => ({ name: part.name, value: part.value ?? 0, index }))
    .filter((part) => part.value > 0);
  const total = positive.reduce((sum, part) => sum + part.value, 0);
  return positive.map((part) => ({ ...part, share: total === 0 ? 0 : part.value / total }));
}

/** A share as a whole percentage: "46%", and "<1%" for a sliver. */
export function formatShare(share: number): string {
  const percent = share * 100;
  if (percent > 0 && percent < 1) return '<1%';
  return `${Math.round(percent)}%`;
}

/** One part of a donut: its share as a ring segment. */
export interface DonutArc extends SharePart {
  /** The SVG path of the segment, round a centre at (0, 0). */
  path: string;
}

/** A point on a circle of `radius`, `turn` of the way round from the top, clockwise. */
function onCircle(radius: number, turn: number): string {
  const angle = turn * 2 * Math.PI - Math.PI / 2;
  return `${round(radius * Math.cos(angle))} ${round(radius * Math.sin(angle))}`;
}

/** A ring segment from `from` to `to` (turns, 0 to 1), between the two radii. */
function ringSegment(from: number, to: number, outer: number, inner: number): string {
  const large = to - from > 0.5 ? 1 : 0;
  return (
    `M${onCircle(outer, from)} A${outer} ${outer} 0 ${large} 1 ${onCircle(outer, to)} ` +
    `L${onCircle(inner, to)} A${inner} ${inner} 0 ${large} 0 ${onCircle(inner, from)} Z`
  );
}

/**
 * The parts of one whole as the segments of a ring, clockwise from the
 * top in the order given, the surface showing between neighbours. A part
 * that is the whole is the full ring.
 */
export function donutArcs(
  parts: readonly { name: string; value: ChartValue }[],
  outer: number,
  inner: number
): DonutArc[] {
  const shares = shareParts(parts);
  // The gap, as a share of the way round at the ring's middle.
  const gap = shares.length > 1 ? MARK_GAP / (Math.PI * (outer + inner)) : 0;
  let at = 0;
  return shares.map((part) => {
    const from = at;
    at += part.share;
    if (shares.length === 1) {
      // An arc cannot end where it starts: two halves make the ring.
      return {
        ...part,
        path: `${ringSegment(0, 0.5, outer, inner)} ${ringSegment(0.5, 1, outer, inner)}`,
      };
    }
    // A sliver thinner than the gap is still drawn, as a hairline.
    const start = from + gap / 2;
    const end = Math.max(start + 0.0005, at - gap / 2);
    return { ...part, path: ringSegment(start, end, outer, inner) };
  });
}

// ── The legend ───────────────────────────────────────────────────────────

/**
 * Pressing a series' name in the legend hides or shows it. The last one
 * showing stays: a chart with nothing on it says nothing.
 */
export function toggleSeries(
  hidden: ReadonlySet<number>,
  index: number,
  count: number
): Set<number> {
  const next = new Set(hidden);
  if (next.has(index)) {
    next.delete(index);
    return next;
  }
  if (count - next.size <= 1) return next;
  next.add(index);
  return next;
}
