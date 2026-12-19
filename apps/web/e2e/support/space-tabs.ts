/**
 * A space page's tabs keep what fits the row and put the rest under More
 * (space-view.tsx, components/tab-overflow.tsx). On a phone a tab may be
 * either; this opens it from wherever it is.
 */

import { expect, type Locator } from '@playwright/test';

/**
 * Opens the tab named `name` on a space page, from the row or from More.
 *
 * The row is fitted after the page draws, and again when it changes width:
 * a tab seen in the row can be under More by the time it is pressed (and
 * the other way round), most often right after a reload. So where the tab
 * is gets looked at again on each try, and a try that pressed nothing
 * useful is given up quickly.
 */
export async function openSpaceTab(main: Locator, name: string | RegExp): Promise<void> {
  const inRow = main.getByRole('tablist', { name: 'Space sections' }).getByRole('tab', { name });
  const menu = main.getByRole('menu', { name: 'More about the space' });
  const brief = { timeout: 2_000 };
  await expect(async () => {
    if ((await inRow.count()) > 0) {
      await inRow.click(brief);
    } else {
      // A try before this one may have left the menu open.
      if ((await menu.count()) === 0) await moreTabs(main).click(brief);
      await menu.getByRole('menuitem', { name }).click(brief);
    }
    // The tab opened is brought into the row.
    await expect(main.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true', brief);
  }).toPass();
}

/** More at the end of the tab row (the header's "⋯" is the page's other More). */
export function moreTabs(main: Locator): Locator {
  return main.getByRole('button', { name: 'More sections', exact: true });
}
