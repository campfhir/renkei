/**
 * A row of tabs too wide for its screen: the tabs that fit stay in the row,
 * in their order, and the rest go under a More menu at its end. The tab
 * that is open always stays in the row, so the person can see where they
 * are; when there is no room for it beside the ones before it, it takes the
 * place of the last of them. Widths are what the browser measured
 * (components/tab-overflow.tsx); this only decides.
 */

export interface TabSplit<T extends string> {
  /** The tabs in the row, in their order. */
  shown: T[];
  /** The tabs under More, in their order; empty when every tab fits. */
  more: T[];
}

export interface TabMeasure<T extends string> {
  /** Every tab, in its order. */
  ids: readonly T[];
  /** Each tab's width, in the same order. */
  widths: readonly number[];
  /** The space between two tabs, and between the last tab and More. */
  gap: number;
  /** How wide the row is. */
  room: number;
  /** How wide the More button is. */
  moreWidth: number;
  /** The open tab. */
  current: T;
}

/** Every tab in the row: what is drawn before anything is measured. */
export const allShown = <T extends string>(ids: readonly T[]): TabSplit<T> => ({
  shown: [...ids],
  more: [],
});

export function splitTabs<T extends string>(measure: TabMeasure<T>): TabSplit<T> {
  const { ids, widths, gap, room, moreWidth, current } = measure;
  const width = (id: T) => widths[ids.indexOf(id)] ?? 0;
  const across = (row: T[]) =>
    row.reduce((sum, id) => sum + width(id), 0) + gap * Math.max(row.length - 1, 0);

  if (across([...ids]) <= room) return allShown(ids);

  // Room for the tabs once More and the gap before it are drawn.
  const budget = room - moreWidth - gap;
  const shown: T[] = [];
  for (const id of ids) {
    if (across([...shown, id]) > budget) break;
    shown.push(id);
  }
  if (!shown.includes(current)) {
    while (shown.length > 0 && across([...shown, current]) > budget) shown.pop();
    shown.push(current);
  }
  const inOrder = ids.filter((id) => shown.includes(id));
  return { shown: inOrder, more: ids.filter((id) => !shown.includes(id)) };
}

/** Whether two splits draw the same row, so a measure that changed nothing redraws nothing. */
export const sameSplit = <T extends string>(a: TabSplit<T>, b: TabSplit<T>): boolean =>
  a.shown.join('\n') === b.shown.join('\n') && a.more.join('\n') === b.more.join('\n');
