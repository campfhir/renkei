'use client';

/**
 * Charts, drawn in SVG and plain HTML with the app's own classes, light
 * and dark: columns (side by side or stacked), horizontal bars, lines
 * (with a wash under them as an area), one whole split into parts as a
 * bar or a donut, a row of headline numbers and a sparkline. chart.model.ts works out where
 * everything sits; these draw it and answer the pointer and the keyboard.
 *
 * What every chart here does the same:
 *
 * - One value axis, round numbers on it, hairline grid.
 * - A series keeps its colour whatever else is hidden (`SERIES`, in order,
 *   eight at most). Text is never in a series' colour: a swatch beside it
 *   says which series it is.
 * - Two or more series get a legend; a press on a name hides that series.
 * - Hovering or focusing a mark shows its value; `onPick` hears a click
 *   (or Enter) on one, and `picked` marks it.
 */

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { cx } from './cx';
import {
  MAX_SERIES,
  areaPathOf,
  axisIsCompact,
  barMarks,
  donutArcs,
  formatNumber,
  formatShare,
  fractionOf,
  labelEvery,
  lineRuns,
  lineX,
  nearestCategory,
  niceTicks,
  pathOf,
  shareParts,
  toggleSeries,
  valueExtent,
  type BarMark,
  type ChartData,
  type ChartValue,
} from './chart.model';

// ── Colour ───────────────────────────────────────────────────────────────

interface SeriesColour {
  fill: string;
  stroke: string;
  bg: string;
  /** The ink of a label printed inside this colour. */
  ink: string;
}

/**
 * The eight series colours, in the order they are given out. The order is
 * what keeps neighbours apart for colour-blind readers, in both themes;
 * change a colour or the order only with a palette check.
 */
const SERIES: readonly SeriesColour[] = [
  {
    fill: 'fill-[#257de0] dark:fill-[#338ced]',
    stroke: 'stroke-[#257de0] dark:stroke-[#338ced]',
    bg: 'bg-[#257de0] dark:bg-[#338ced]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#f47230] dark:fill-[#e76624]',
    stroke: 'stroke-[#f47230] dark:stroke-[#e76624]',
    bg: 'bg-[#f47230] dark:bg-[#e76624]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#00b894] dark:fill-[#00a888]',
    stroke: 'stroke-[#00b894] dark:stroke-[#00a888]',
    bg: 'bg-[#00b894] dark:bg-[#00a888]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#f2a600] dark:fill-[#d28e05]',
    stroke: 'stroke-[#f2a600] dark:stroke-[#d28e05]',
    bg: 'bg-[#f2a600] dark:bg-[#d28e05]',
    ink: 'text-gray-950 dark:text-white',
  },
  {
    fill: 'fill-[#ee7fac] dark:fill-[#e24d8b]',
    stroke: 'stroke-[#ee7fac] dark:stroke-[#e24d8b]',
    bg: 'bg-[#ee7fac] dark:bg-[#e24d8b]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#008a17] dark:fill-[#0aac23]',
    stroke: 'stroke-[#008a17] dark:stroke-[#0aac23]',
    bg: 'bg-[#008a17] dark:bg-[#0aac23]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#6a4ce2] dark:fill-[#9887ef]',
    stroke: 'stroke-[#6a4ce2] dark:stroke-[#9887ef]',
    bg: 'bg-[#6a4ce2] dark:bg-[#9887ef]',
    ink: 'text-white',
  },
  {
    fill: 'fill-[#ec4647] dark:fill-[#eb6263]',
    stroke: 'stroke-[#ec4647] dark:stroke-[#eb6263]',
    bg: 'bg-[#ec4647] dark:bg-[#eb6263]',
    ink: 'text-white',
  },
];

function colourOf(series: number): SeriesColour {
  return SERIES[series % MAX_SERIES];
}

/**
 * A series colour as a background, for marks drawn in boxes, not in an
 * SVG: a timeline's bars. The same colours in the same order, round again
 * after the eighth.
 */
export function seriesBgClass(series: number): string {
  return colourOf(series).bg;
}

/** The card a chart sits on, as a stroke: the gap between marks and the ring round a dot. */
const SURFACE_STROKE = 'stroke-white dark:stroke-gray-950';
const GRID = 'stroke-gray-200 dark:stroke-gray-800';
const BASELINE = 'stroke-gray-300 dark:stroke-gray-700';
const AXIS_TEXT = 'fill-gray-500 text-[11px] tabular-nums dark:fill-gray-400';
const QUIET_TEXT = 'text-gray-500 dark:text-gray-400';

// ── Shared pieces ────────────────────────────────────────────────────────

/** One mark a person picked: a category, and the series when the mark is one series' own. */
export interface ChartPick {
  category: number;
  series: number | null;
}

export interface ChartProps {
  data: ChartData;
  /** The plot's height in pixels, axis labels included. */
  height?: number;
  /** Hears a click, or Enter, on a mark. */
  onPick?: (pick: ChartPick) => void;
  picked?: ChartPick | null;
  className?: string;
}

/** The width an element is drawn at, measured, so text is never scaled with the chart. */
function useWidth(initial: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const now = Math.round(element.getBoundingClientRect().width);
      if (now > 0) setWidth(now);
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Which series are hidden, and the legend's press. */
function useHidden(count: number): [ReadonlySet<number>, (index: number) => void] {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  return [hidden, (index) => setHidden((now) => toggleSeries(now, index, count))];
}

export interface LegendProps {
  names: readonly string[];
  hidden?: ReadonlySet<number>;
  /** A press on a name; without it the legend only names the series. */
  onToggle?: (index: number) => void;
  /** How the swatch is drawn: a block for bars, a stroke for lines. */
  mark?: 'block' | 'line';
  className?: string;
}

/** The series by name, each beside its colour; a pressed name hides its series. */
export function Legend({ names, hidden, onToggle, mark = 'block', className }: LegendProps) {
  return (
    <div className={cx('flex flex-wrap gap-x-4 gap-y-1 text-xs', className)}>
      {names.map((name, index) => {
        const off = hidden?.has(index) ?? false;
        const swatch = (
          <span
            aria-hidden="true"
            className={cx(
              'inline-block shrink-0',
              mark === 'line' ? 'h-0.5 w-3 rounded-full' : 'h-2.5 w-2.5 rounded-sm',
              colourOf(index).bg,
              off && 'opacity-30'
            )}
          />
        );
        const label = <span className={cx(off && 'line-through opacity-60')}>{name}</span>;
        if (!onToggle) {
          return (
            <span key={name} className="inline-flex items-center gap-1.5">
              {swatch}
              {label}
            </span>
          );
        }
        return (
          <button
            key={name}
            type="button"
            aria-pressed={!off}
            title={off ? `Show ${name}` : `Hide ${name}`}
            onClick={() => onToggle(index)}
            className="inline-flex items-center gap-1.5 rounded-sm hover:underline"
          >
            {swatch}
            {label}
          </button>
        );
      })}
    </div>
  );
}

interface TipRow {
  series: number;
  name: string;
  value: ChartValue;
}

/** The small box beside the pointer: the category, then each series' value, the number first. */
function Tip({
  left,
  top,
  title,
  rows,
  width,
}: {
  left: number;
  top: number;
  title: string;
  rows: readonly TipRow[];
  width: number;
}) {
  // Kept inside the chart: past the middle it sits to the pointer's left.
  const flip = left > width / 2;
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-10 max-w-[70%] rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs shadow-md dark:border-gray-700 dark:bg-gray-900"
      style={{
        top: Math.max(0, top),
        ...(flip ? { right: width - left + 10 } : { left: left + 10 }),
      }}
    >
      <div className={cx('mb-0.5 truncate', QUIET_TEXT)}>{title}</div>
      {rows.map((row) => (
        <div key={row.series} className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            aria-hidden="true"
            className={cx('h-0.5 w-2.5 shrink-0 rounded-full', colourOf(row.series).bg)}
          />
          <span className="font-semibold tabular-nums">
            {row.value === null ? '–' : formatNumber(row.value)}
          </span>
          <span className={cx('truncate', QUIET_TEXT)}>{row.name}</span>
        </div>
      ))}
    </div>
  );
}

/** The room round a plot for its axis labels. */
const MARGIN = { top: 8, right: 8, bottom: 24, left: 44 };

/** The value axis's grid and numbers, and the zero line. */
function ValueAxis({
  ticks,
  width,
  height,
}: {
  ticks: readonly number[];
  width: number;
  height: number;
}) {
  const compact = axisIsCompact(ticks);
  return (
    <g>
      {ticks.map((tick) => {
        const y = height * (1 - fractionOf(tick, ticks));
        return (
          <g key={tick}>
            <line x1={0} x2={width} y1={y} y2={y} className={tick === 0 ? BASELINE : GRID} />
            <text x={-8} y={y} dy="0.32em" textAnchor="end" className={AXIS_TEXT}>
              {formatNumber(tick, compact)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** The category names under a plot, thinned so none touch. `xOf` is each one's middle. */
function CategoryAxis({
  categories,
  width,
  height,
  xOf,
}: {
  categories: readonly string[];
  width: number;
  height: number;
  xOf: (index: number) => number;
}) {
  const every = labelEvery(categories, width);
  const last = categories.length - 1;
  return (
    <g>
      {categories.map((name, index) => {
        if (index % every !== 0) return null;
        // The end labels are kept inside the plot's own width.
        const anchor =
          index === 0 && xOf(0) < 20
            ? 'start'
            : index === last && xOf(last) > width - 20
              ? 'end'
              : 'middle';
        return (
          <text
            key={index}
            x={xOf(index)}
            y={height + 16}
            textAnchor={anchor}
            className={AXIS_TEXT}
          >
            {name}
          </text>
        );
      })}
    </g>
  );
}

function isPicked(picked: ChartPick | null | undefined, category: number, series: number | null) {
  return picked?.category === category && (picked.series === null || picked.series === series);
}

function onEnter(event: KeyboardEvent, act: () => void): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  act();
}

// ── Columns ──────────────────────────────────────────────────────────────

/** A bar's outline: square where it stands on the zero line, rounded at its free end. */
function barPath(mark: BarMark): string {
  const { x, y, width, height } = mark;
  const radius = mark.end ? Math.min(4, width / 2, height) : 0;
  if (radius === 0) return `M${x} ${y}h${width}v${height}h${-width}Z`;
  if (mark.value >= 0) {
    return `M${x} ${y + height}V${y + radius}q0 ${-radius} ${radius} ${-radius}H${x + width - radius}q${radius} 0 ${radius} ${radius}V${y + height}Z`;
  }
  return `M${x} ${y}V${y + height - radius}q0 ${radius} ${radius} ${radius}H${x + width - radius}q${radius} 0 ${radius} ${-radius}V${y}Z`;
}

export interface BarChartProps extends ChartProps {
  /** One on another instead of side by side. */
  stacked?: boolean;
}

/** Columns: one per category and series, growing from zero. */
export function BarChart({
  data,
  stacked = false,
  height = 260,
  onPick,
  picked,
  className,
}: BarChartProps) {
  const [ref, width] = useWidth(640);
  const [hidden, toggle] = useHidden(data.series.length);
  const [hover, setHover] = useState<BarMark | null>(null);

  const plot = {
    width: Math.max(40, width - MARGIN.left - MARGIN.right),
    height: Math.max(40, height - MARGIN.top - MARGIN.bottom),
  };
  const extent = valueExtent(data, hidden, { stacked, fromZero: true });
  const ticks = niceTicks(extent.min, extent.max);
  const marks = barMarks(data, hidden, ticks, plot, stacked);
  const slot = plot.width / Math.max(1, data.categories.length);

  return (
    <div className={className}>
      <div ref={ref} className="relative" style={{ height }}>
        <svg width={width} height={height} role="img" aria-label="Bar chart">
          <g transform={`translate(${MARGIN.left} ${MARGIN.top})`}>
            <ValueAxis ticks={ticks} width={plot.width} height={plot.height} />
            <CategoryAxis
              categories={data.categories}
              width={plot.width}
              height={plot.height}
              xOf={(index) => slot * (index + 0.5)}
            />
            {marks.map((mark) => {
              const name = data.series[mark.series].name;
              const lit = hover?.series === mark.series && hover.category === mark.category;
              const pick = () => onPick?.({ category: mark.category, series: mark.series });
              return (
                <g key={`${mark.series}-${mark.category}`}>
                  <path
                    d={barPath(mark)}
                    className={cx(
                      colourOf(mark.series).fill,
                      lit && 'opacity-80',
                      isPicked(picked, mark.category, mark.series) &&
                        'stroke-gray-900 stroke-2 dark:stroke-white'
                    )}
                  />
                  {/* The press and the hover take more than the painted bar. */}
                  <rect
                    x={mark.x - 1}
                    y={Math.min(mark.y, plot.height - 24)}
                    width={mark.width + 2}
                    height={Math.max(mark.height, 24)}
                    fill="transparent"
                    tabIndex={0}
                    role={onPick ? 'button' : 'img'}
                    aria-label={`${name}, ${data.categories[mark.category]}: ${formatNumber(mark.value)}`}
                    className={cx('outline-none', onPick && 'cursor-pointer')}
                    onPointerEnter={() => setHover(mark)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => setHover(mark)}
                    onBlur={() => setHover(null)}
                    onClick={pick}
                    onKeyDown={(event) => onEnter(event, pick)}
                  />
                </g>
              );
            })}
          </g>
        </svg>
        {hover && (
          <Tip
            left={MARGIN.left + hover.x + hover.width / 2}
            top={MARGIN.top + hover.y - 8}
            title={data.categories[hover.category]}
            rows={[
              { series: hover.series, name: data.series[hover.series].name, value: hover.value },
            ]}
            width={width}
          />
        )}
      </div>
      {data.series.length > 1 && (
        <Legend
          className="mt-2"
          names={data.series.map((series) => series.name)}
          hidden={hidden}
          onToggle={toggle}
        />
      )}
    </div>
  );
}

// ── Lines ────────────────────────────────────────────────────────────────

export interface LineChartProps extends ChartProps {
  /** A wash of each series' colour under its line. */
  area?: boolean;
}

/** Lines over the categories in order: a trend. The pointer finds the nearest category. */
export function LineChart({
  data,
  area = false,
  height = 260,
  onPick,
  picked,
  className,
}: LineChartProps) {
  const [ref, width] = useWidth(640);
  const [hidden, toggle] = useHidden(data.series.length);
  const [hover, setHover] = useState<number | null>(null);

  const plot = {
    width: Math.max(40, width - MARGIN.left - MARGIN.right),
    height: Math.max(40, height - MARGIN.top - MARGIN.bottom),
  };
  const count = data.categories.length;
  const extent = valueExtent(data, hidden, { fromZero: area });
  const ticks = niceTicks(extent.min, extent.max);
  const baseline = plot.height * (1 - fractionOf(Math.max(ticks[0], 0), ticks));
  const shown = data.series
    .map((series, index) => ({ series, index }))
    .filter((entry) => !hidden.has(entry.index));
  const at = hover ?? picked?.category ?? null;

  const find = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(nearestCategory(event.clientX - box.left, count, plot.width));
  };
  const step = (event: KeyboardEvent<SVGRectElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const move = event.key === 'ArrowRight' ? 1 : -1;
      setHover((now) => Math.max(0, Math.min(count - 1, (now ?? (move > 0 ? -1 : count)) + move)));
      return;
    }
    if (hover !== null) onEnter(event, () => onPick?.({ category: hover, series: null }));
  };

  return (
    <div className={className}>
      <div ref={ref} className="relative" style={{ height }}>
        <svg width={width} height={height} role="img" aria-label="Line chart">
          <g transform={`translate(${MARGIN.left} ${MARGIN.top})`}>
            <ValueAxis ticks={ticks} width={plot.width} height={plot.height} />
            <CategoryAxis
              categories={data.categories}
              width={plot.width}
              height={plot.height}
              xOf={(index) => lineX(index, count, plot.width)}
            />
            {at !== null && (
              <line
                x1={lineX(at, count, plot.width)}
                x2={lineX(at, count, plot.width)}
                y1={0}
                y2={plot.height}
                className={BASELINE}
              />
            )}
            {shown.map(({ series, index }) => {
              const runs = lineRuns(series, ticks, plot);
              const end = runs[runs.length - 1]?.at(-1);
              const colour = colourOf(index);
              return (
                <g key={index}>
                  {area &&
                    runs.map((run) => (
                      <path
                        key={`area-${run[0].category}`}
                        d={areaPathOf(run, baseline)}
                        className={cx(colour.fill, 'opacity-10')}
                      />
                    ))}
                  {runs.map((run) =>
                    run.length === 1 ? (
                      // A point with no neighbour is still a point.
                      <circle
                        key={`dot-${run[0].category}`}
                        cx={run[0].x}
                        cy={run[0].y}
                        r={2}
                        className={colour.fill}
                      />
                    ) : (
                      <path
                        key={`line-${run[0].category}`}
                        d={pathOf(run)}
                        fill="none"
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        className={colour.stroke}
                      />
                    )
                  )}
                  {end && (
                    <circle
                      cx={end.x}
                      cy={end.y}
                      r={4}
                      strokeWidth={2}
                      className={cx(colour.fill, SURFACE_STROKE)}
                    />
                  )}
                  {at !== null && typeof series.values[at] === 'number' && (
                    <circle
                      cx={lineX(at, count, plot.width)}
                      cy={plot.height * (1 - fractionOf(series.values[at] ?? 0, ticks))}
                      r={4}
                      strokeWidth={2}
                      className={cx(colour.fill, SURFACE_STROKE)}
                    />
                  )}
                </g>
              );
            })}
            {/* One sheet over the plot hears the pointer and the arrow keys. */}
            <rect
              x={0}
              y={0}
              width={plot.width}
              height={plot.height}
              fill="transparent"
              tabIndex={0}
              role={onPick ? 'button' : 'img'}
              aria-label="Values by category; the arrow keys move along the line"
              className={cx('outline-none', onPick && 'cursor-pointer')}
              onPointerMove={find}
              onPointerLeave={() => setHover(null)}
              onBlur={() => setHover(null)}
              onClick={() => hover !== null && onPick?.({ category: hover, series: null })}
              onKeyDown={step}
            />
          </g>
        </svg>
        {hover !== null && (
          <Tip
            left={MARGIN.left + lineX(hover, count, plot.width)}
            top={MARGIN.top}
            title={data.categories[hover]}
            rows={shown.map(({ series, index }) => ({
              series: index,
              name: series.name,
              value: series.values[hover] ?? null,
            }))}
            width={width}
          />
        )}
      </div>
      {data.series.length > 1 && (
        <Legend
          className="mt-2"
          names={data.series.map((series) => series.name)}
          hidden={hidden}
          onToggle={toggle}
          mark="line"
        />
      )}
    </div>
  );
}

// ── Horizontal bars ──────────────────────────────────────────────────────

/**
 * A row per category: its name, a bar per series and the number. For
 * names too long to sit under a column, and for ranking parts of a whole.
 * Bars are measured from zero; a value below zero draws no bar and keeps
 * its number.
 */
export function HorizontalBarChart({ data, onPick, picked, className }: ChartProps) {
  const [hidden, toggle] = useHidden(data.series.length);
  const extent = valueExtent(data, hidden, { fromZero: true });
  const most = Math.max(extent.max, 0) || 1;
  const shown = data.series
    .map((series, index) => ({ series, index }))
    .filter((entry) => !hidden.has(entry.index));

  return (
    <div className={className}>
      <div className="grid grid-cols-[minmax(4rem,max-content)_1fr] items-center gap-x-3 gap-y-2 text-xs">
        {data.categories.map((name, category) => (
          <div key={category} className="contents">
            <div className="max-w-48 truncate" title={name}>
              {name}
            </div>
            <div className="flex flex-col gap-0.5">
              {shown.map(({ series, index }) => {
                const value = series.values[category];
                const share = typeof value === 'number' ? Math.max(0, value) / most : 0;
                const pick = () => onPick?.({ category, series: index });
                return (
                  <div
                    key={index}
                    tabIndex={0}
                    role={onPick ? 'button' : 'img'}
                    aria-label={`${series.name}, ${name}: ${typeof value === 'number' ? formatNumber(value) : 'no value'}`}
                    title={`${series.name}: ${typeof value === 'number' ? formatNumber(value) : '–'}`}
                    onClick={pick}
                    onKeyDown={(event) => onEnter(event, pick)}
                    className={cx(
                      'flex items-center gap-2 rounded-sm',
                      onPick && 'cursor-pointer',
                      isPicked(picked, category, index) && 'bg-gray-100 dark:bg-gray-800'
                    )}
                  >
                    <div className="h-3 flex-1">
                      <div
                        className={cx('h-full rounded-r-sm', colourOf(index).bg)}
                        style={{ width: `${share * 100}%` }}
                      />
                    </div>
                    <span className="w-14 shrink-0 text-right font-medium tabular-nums">
                      {typeof value === 'number'
                        ? formatNumber(value, Math.abs(value) >= 10_000)
                        : '–'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {data.series.length > 1 && (
        <Legend
          className="mt-3"
          names={data.series.map((series) => series.name)}
          hidden={hidden}
          onToggle={toggle}
        />
      )}
    </div>
  );
}

// ── One whole, split into parts ──────────────────────────────────────────

export interface ShareBarProps {
  parts: readonly { name: string; value: ChartValue }[];
  onPick?: (index: number) => void;
  picked?: number | null;
  className?: string;
}

/**
 * One bar for one whole, a block per part as wide as its share, the share
 * printed on a block wide enough to hold it. For six parts or fewer, read
 * at a glance; to compare parts closely, use horizontal bars.
 */
export function ShareBar({ parts, onPick, picked, className }: ShareBarProps) {
  const [ref, width] = useWidth(640);
  const shares = shareParts(parts);
  return (
    <div className={className}>
      <div ref={ref} className="flex h-7 w-full gap-0.5">
        {shares.map((part) => {
          const label = formatShare(part.share);
          // Printed only where it fits with room either side.
          const fits = part.share * width >= label.length * 7 + 14;
          const colour = colourOf(part.index);
          const pick = () => onPick?.(part.index);
          return (
            <div
              key={part.index}
              tabIndex={0}
              role={onPick ? 'button' : 'img'}
              aria-label={`${part.name}: ${formatNumber(part.value)}, ${label}`}
              title={`${part.name}: ${formatNumber(part.value)} (${label})`}
              onClick={pick}
              onKeyDown={(event) => onEnter(event, pick)}
              style={{ width: `${part.share * 100}%` }}
              className={cx(
                'flex min-w-0.5 items-center rounded-sm px-1.5 text-xs font-medium tabular-nums',
                colour.bg,
                colour.ink,
                onPick && 'cursor-pointer',
                picked === part.index && 'ring-2 ring-gray-900 dark:ring-white'
              )}
            >
              {fits ? label : null}
            </div>
          );
        })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {shares.map((part) => (
          <li key={part.index} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className={cx(
                'inline-block h-2.5 w-2.5 shrink-0 rounded-sm',
                colourOf(part.index).bg
              )}
            />
            <span>{part.name}</span>
            <span className={cx('tabular-nums', QUIET_TEXT)}>{formatNumber(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface DonutChartProps extends ShareBarProps {
  /** The ring's width and height in pixels. */
  size?: number;
  /** What the number in the middle is called. */
  totalLabel?: string;
}

/**
 * One whole as a ring, the total in its middle and the parts listed
 * beside it with their amounts and shares. For a handful of parts whose
 * rough proportions matter; to compare close values, use horizontal bars.
 */
export function DonutChart({
  parts,
  size = 180,
  totalLabel = 'Total',
  onPick,
  picked,
  className,
}: DonutChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const outer = size / 2;
  const arcs = donutArcs(parts, outer, outer * 0.62);
  const total = arcs.reduce((sum, arc) => sum + arc.value, 0);
  // The middle names the part under the pointer, or the whole.
  const shown = arcs.find((arc) => arc.index === hover) ?? { name: totalLabel, value: total };
  return (
    <div className={cx('flex flex-wrap items-center gap-x-6 gap-y-3', className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} role="img" aria-label="Donut chart">
          <g transform={`translate(${outer} ${outer})`}>
            {arcs.map((arc) => {
              const pick = () => onPick?.(arc.index);
              const label = `${arc.name}: ${formatNumber(arc.value)}, ${formatShare(arc.share)}`;
              return (
                <path
                  key={arc.index}
                  d={arc.path}
                  tabIndex={0}
                  role={onPick ? 'button' : 'img'}
                  aria-label={label}
                  className={cx(
                    'outline-none',
                    colourOf(arc.index).fill,
                    onPick && 'cursor-pointer',
                    hover === arc.index && 'opacity-80',
                    picked === arc.index && 'stroke-gray-900 stroke-2 dark:stroke-white'
                  )}
                  onPointerEnter={() => setHover(arc.index)}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover(arc.index)}
                  onBlur={() => setHover(null)}
                  onClick={pick}
                  onKeyDown={(event) => onEnter(event, pick)}
                >
                  <title>{label}</title>
                </path>
              );
            })}
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl leading-6 font-semibold">
            {formatNumber(shown.value, shown.value >= 10_000)}
          </span>
          <span className={cx('max-w-[60%] truncate text-[11px]', QUIET_TEXT)}>{shown.name}</span>
        </div>
      </div>
      {/* Wide enough to read: beside the ring where there is room, under it where not. */}
      <ul className="max-w-xs min-w-44 flex-1 space-y-1 text-xs">
        {arcs.map((arc) => (
          <li key={arc.index} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cx('inline-block h-2.5 w-2.5 shrink-0 rounded-sm', colourOf(arc.index).bg)}
            />
            <span className="min-w-0 flex-1 truncate">{arc.name}</span>
            <span className="font-medium tabular-nums">{formatNumber(arc.value)}</span>
            <span className={cx('w-9 text-right tabular-nums', QUIET_TEXT)}>
              {formatShare(arc.share)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Headline numbers ─────────────────────────────────────────────────────

export interface SparklineProps {
  values: readonly ChartValue[];
  width?: number;
  height?: number;
  className?: string;
}

/** A trend with no axes, for beside a number: the shape, and a dot on the latest value. */
export function Sparkline({ values, width = 96, height = 28, className }: SparklineProps) {
  const numbers = values.filter((value): value is number => typeof value === 'number');
  if (numbers.length === 0) return null;
  const low = Math.min(...numbers);
  const high = Math.max(...numbers);
  const pad = 4;
  const ticks = low === high ? [low - 1, high + 1] : [low, high];
  const [run] = lineRuns({ name: '', values: numbers }, ticks, {
    width: width - pad * 2,
    height: height - pad * 2,
  });
  const last = run[run.length - 1];
  return (
    <svg width={width} height={height} aria-hidden="true" className={cx('shrink-0', className)}>
      <g transform={`translate(${pad} ${pad})`}>
        <path
          d={pathOf(run)}
          fill="none"
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-gray-400 dark:stroke-gray-500"
        />
        <circle cx={last.x} cy={last.y} r={2.5} className={SERIES[0].fill} />
      </g>
    </svg>
  );
}

export interface StatProps {
  label: ReactNode;
  /** A number is shortened when long (12.9K); text is shown as given. */
  value: number | string | null;
  /** The change against `deltaLabel`'s period: "+4.2%". */
  delta?: string;
  /** Whether the change is good news (green), bad (red), or neither. */
  deltaTone?: 'good' | 'bad' | 'neutral';
  /** What the change is against: "vs last month". */
  deltaLabel?: string;
  /** Recent values, drawn as a sparkline beside the number. */
  trend?: readonly ChartValue[];
  className?: string;
}

const DELTA_TONE: Record<NonNullable<StatProps['deltaTone']>, string> = {
  good: 'text-green-700 dark:text-green-400',
  bad: 'text-red-700 dark:text-red-400',
  neutral: QUIET_TEXT,
};

/** One headline number: what it is, the number, and how it has moved. */
export function Stat({
  label,
  value,
  delta,
  deltaTone = 'neutral',
  deltaLabel,
  trend,
  className,
}: StatProps) {
  const shown =
    value === null
      ? '–'
      : typeof value === 'number'
        ? formatNumber(value, Math.abs(value) >= 10_000)
        : value;
  return (
    <div className={cx('min-w-0', className)}>
      <div className={cx('truncate text-xs', QUIET_TEXT)}>{label}</div>
      <div className="mt-0.5 flex items-end justify-between gap-3">
        <div
          className="text-2xl leading-8 font-semibold"
          title={typeof value === 'number' ? formatNumber(value) : undefined}
        >
          {shown}
        </div>
        {trend && <Sparkline values={trend} />}
      </div>
      {delta && (
        <div className="mt-0.5 text-xs">
          <span className={cx('font-medium', DELTA_TONE[deltaTone])}>{delta}</span>
          {deltaLabel && <span className={cx('ml-1', QUIET_TEXT)}>{deltaLabel}</span>}
        </div>
      )}
    </div>
  );
}
