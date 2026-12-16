/**
 * invariant: pure. The tool that reads the statistics from Mirth and shows
 * them is index.ts's mirth_show_statistics.
 */

import { isRecord } from '@renkei/guards';
import type { TableCell } from '@renkei/ui/pure';

/** vendor: the counts Mirth keeps per channel, by its own keys. */
export const MIRTH_COUNTS = ['received', 'filtered', 'queued', 'sent', 'error'] as const;
export type MirthCount = (typeof MIRTH_COUNTS)[number];

const LABEL: Record<MirthCount, string> = {
  received: 'Received',
  filtered: 'Filtered',
  queued: 'Queued',
  sent: 'Sent',
  error: 'Errored',
};

function count(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

export interface StatisticsTable {
  columns: string[];
  rows: TableCell[][];
  /** invariant: how many channels had statistics, before the top N was kept. */
  total: number;
  /** invariant: true when some channels were left out. */
  cut: boolean;
}

/**
 * invariant: sorted by the first count, largest first, and cut to `top`. A
 * channel with no name on record keeps its id.
 */
export function statisticsTable(
  entries: readonly unknown[],
  nameOf: ReadonlyMap<string, string>,
  counts: readonly MirthCount[],
  options: { top: number }
): StatisticsTable {
  const rows = entries
    .filter(isRecord)
    .map((entry): TableCell[] => {
      const id = typeof entry.channelId === 'string' ? entry.channelId : String(entry.channelId);
      return [nameOf.get(id) ?? id, ...counts.map((name) => count(entry[name]))];
    })
    // why: indexed, so channels that tie keep the order Mirth gave them.
    .map((row, index) => ({ row, index }))
    .sort((a, b) => count(b.row[1]) - count(a.row[1]) || a.index - b.index)
    .map((entry) => entry.row);
  return {
    columns: ['Channel', ...counts.map((name) => LABEL[name])],
    rows: rows.slice(0, options.top),
    total: rows.length,
    cut: rows.length > options.top,
  };
}
