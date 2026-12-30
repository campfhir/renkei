'use client';

/**
 * A chart request (chart-spec.ts) drawn whole: a card with its title, the
 * chart, a switch to the same data as a table, and where the data came
 * from. A press on a mark picks it: the value is said in words under the
 * chart, with a button that offers the chat a question about it (ask.ts).
 */

import { useState } from 'react';
import { askChat, canAskChat } from './ask';
import { Button } from './button';
import { Card } from './card';
import {
  BarChart,
  DonutChart,
  HorizontalBarChart,
  LineChart,
  ShareBar,
  Stat,
  type ChartPick,
} from './chart';
import { formatNumber } from './chart.model';
import { chartDataOf, followUpQuestion, statTilesOf, type ChartSpec } from './chart-spec';
import { cx } from './cx';
import { DataTable } from './table';

export interface ChartViewProps {
  spec: ChartSpec;
  /**
   * Hears the question a picked value offers. Left out, the question goes
   * to the chat the view is shown in, when there is one.
   */
  onAsk?: (question: string) => void;
  /**
   * Without the card and the title: for a place that already frames and
   * names the view, as a chat's own card does.
   */
  frameless?: boolean;
  /** The plot's height in pixels, for a bar or line chart set in a place of a given size. */
  height?: number;
  className?: string;
}

type Showing = 'chart' | 'table';

/** What was picked, as the view names it. */
function pickedValue(spec: ChartSpec, pick: ChartPick) {
  const data = chartDataOf(spec);
  // A line picks a whole category: its first series speaks for it.
  const series = data.series[pick.series ?? 0];
  return {
    category: data.categories[pick.category] ?? '',
    series: series?.name ?? '',
    value: series?.values[pick.category] ?? null,
    wholeCategory: pick.series === null && data.series.length > 1,
  };
}

export function ChartView({ spec, onAsk, frameless = false, height, className }: ChartViewProps) {
  const [showing, setShowing] = useState<Showing>('chart');
  const [pick, setPick] = useState<ChartPick | null>(null);
  const data = chartDataOf(spec);
  const isTable = spec.kind === 'table';
  const picked = pick ? pickedValue(spec, pick) : null;
  const asks = onAsk !== undefined || canAskChat();

  const ask = () => {
    if (!picked) return;
    const question = followUpQuestion(spec, {
      category: picked.category,
      series: picked.wholeCategory ? '' : picked.series,
      value: picked.value,
    });
    if (onAsk) onAsk(question);
    else askChat(question);
  };

  const chart = () => {
    switch (spec.kind) {
      case 'bar':
        return <BarChart data={data} height={height} onPick={setPick} picked={pick} />;
      case 'stacked-bar':
        return <BarChart data={data} height={height} stacked onPick={setPick} picked={pick} />;
      case 'horizontal-bar':
        return <HorizontalBarChart data={data} onPick={setPick} picked={pick} />;
      case 'line':
        return <LineChart data={data} height={height} onPick={setPick} picked={pick} />;
      case 'area':
        return <LineChart data={data} height={height} area onPick={setPick} picked={pick} />;
      case 'share':
        return (
          <ShareBar
            parts={data.categories.map((name, index) => ({
              name,
              value: data.series[0]?.values[index] ?? null,
            }))}
            onPick={(index) => setPick({ category: index, series: 0 })}
            picked={pick?.category ?? null}
          />
        );
      case 'donut':
        return (
          <DonutChart
            parts={data.categories.map((name, index) => ({
              name,
              value: data.series[0]?.values[index] ?? null,
            }))}
            totalLabel={data.series[0]?.name}
            onPick={(index) => setPick({ category: index, series: 0 })}
            picked={pick?.category ?? null}
          />
        );
      case 'stats':
        return (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {statTilesOf(spec).map((tile) => (
              <Stat key={tile.label} label={tile.label} value={tile.value} />
            ))}
          </div>
        );
      case 'table':
        return null;
    }
  };

  const views = !isTable && (
    <div role="group" aria-label="View" className="flex shrink-0 gap-1">
      {(['chart', 'table'] as const).map((view) => (
        <Button
          key={view}
          size="sm"
          variant={showing === view ? 'secondary' : 'quiet'}
          aria-pressed={showing === view}
          onClick={() => setShowing(view)}
        >
          {view === 'chart' ? 'Chart' : 'Table'}
        </Button>
      ))}
    </div>
  );
  const subtitle = spec.subtitle && (
    <p className="text-xs text-gray-500 dark:text-gray-400">{spec.subtitle}</p>
  );

  const content = (
    <>
      {isTable || showing === 'table' ? (
        <DataTable columns={spec.columns} rows={spec.rows} />
      ) : (
        chart()
      )}
      {picked && !isTable && showing === 'chart' && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-gray-50 px-3 py-2 text-xs dark:bg-gray-900"
        >
          <span>
            <span className="font-medium">{picked.category}</span>
            {' · '}
            {picked.series}:{' '}
            <span className="font-semibold tabular-nums">
              {picked.value === null ? 'no value' : formatNumber(picked.value)}
            </span>
          </span>
          <span className="flex gap-1">
            {asks && (
              <Button size="sm" onClick={ask}>
                Ask about this
              </Button>
            )}
            <Button size="sm" variant="quiet" onClick={() => setPick(null)}>
              Clear
            </Button>
          </span>
        </div>
      )}
      {spec.note && (
        <p className={cx('mt-3 text-[11px] text-gray-500 dark:text-gray-400')}>{spec.note}</p>
      )}
    </>
  );

  // Where the place it is shown already frames and names it, only what is
  // left: the subtitle and the switch on one row, then the view.
  if (frameless) {
    return (
      <div className={className}>
        {(subtitle || views) && (
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">{subtitle}</div>
            {views}
          </div>
        )}
        {content}
      </div>
    );
  }
  return (
    <Card className={className} title={spec.title} actions={views}>
      {subtitle && <div className="-mt-2 mb-3">{subtitle}</div>}
      {content}
    </Card>
  );
}
