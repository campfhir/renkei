/**
 * A space page's tabs keep what fits the row and put the rest under More
 * (space-view.tsx, components/tab-overflow.tsx). On a phone a tab may be
 * either; this opens it from wherever it is.
 */

import { expect, type Locator } from '@playwright/test';

/** Opens the tab named `name` on a space page, from the row or from More. */
export async function openSpaceTab(main: Locator, name: string | RegExp): Promise<void> {
  const inRow = main.getByRole('tablist', { name: 'Space sections' }).getByRole('tab', { name });
  if ((await inRow.count()) === 0) {
    await moreTabs(main).click();
    await main
      .getByRole('menu', { name: 'More about the space' })
      .getByRole('menuitem', { name })
      .click();
  } else {
    await inRow.click();
  }
  // The tab opened is brought into the row.
  await expect(main.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
}

/** More at the end of the tab row (the header's "⋯" is the page's other More). */
export function moreTabs(main: Locator): Locator {
  return main.getByRole('button', { name: 'More sections', exact: true });
}
