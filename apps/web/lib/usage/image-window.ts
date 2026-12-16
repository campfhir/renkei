/**
 * invariant: nothing here touches a database. The two usage pages' viewers
 * (client components) import it.
 */

export interface ImageUserRow {
  subject: string;
  label: string;
  images: number;
  /**
   * invariant: the size of the files as kept, the measure the board ranks by.
   */
  bytes: number;
  /** invariant: the tokens the provider billed, where it reports any. */
  inputTokens: number;
  outputTokens: number;
}

export interface RankedImageUserRow extends ImageUserRow {
  /** invariant: 1-based, among everyone with any images in the window. */
  rank: number;
}

export function rankImageUsers(
  rows: readonly ImageUserRow[],
  subject: string | null,
  top = 5
): { top: RankedImageUserRow[]; selected: RankedImageUserRow | null } {
  const ranked = rows
    .filter((row) => row.images > 0)
    .sort((left, right) => right.bytes - left.bytes || left.label.localeCompare(right.label))
    .map((row, index) => ({ ...row, rank: index + 1 }));
  return {
    top: ranked.slice(0, top),
    selected: subject === null ? null : (ranked.find((row) => row.subject === subject) ?? null),
  };
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * why: 1024 to the step, like the file chips. Whole numbers where the number is
 * already large, so a column of them lines up. A figure that would round up to
 * the next unit's 1024 moves to that unit instead.
 *
 * example: `812 B`, `3.4 MB`, `1.20 GB`.
 */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (unit < UNITS.length - 1 && Math.round(value) >= 1024) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const digits = unit >= 3 ? 2 : value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/**
 * invariant: `gapAtRank` is the rank before which an ellipsis says ranks were
 * skipped, or null when none were.
 */
export function boardRows(
  top: RankedImageUserRow[],
  selected: RankedImageUserRow | null
): { rows: RankedImageUserRow[]; gapAtRank: number | null } {
  if (selected === null || top.some((row) => row.subject === selected.subject)) {
    return { rows: top, gapAtRank: null };
  }
  return {
    rows: [...top, selected],
    gapAtRank: selected.rank > top.length + 1 ? selected.rank : null,
  };
}
