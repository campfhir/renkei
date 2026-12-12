/**
 * Review screenshots: pictures saved under test-results/ for a person to
 * look at. No test compares one with anything, so taking them in every
 * run only cost time; they are taken only in a review run, with
 * `E2E_SCREENS` set (`pnpm --filter renkei e2e:screens`), like the tour
 * walk's `E2E_TOURS`. A spec that needs a picture's bytes (to compare two
 * moments, to measure it) calls `screenshot()` itself.
 *
 *   await reviewShot(page, { path, fullPage: true });
 *   await reviewShot(card, { path });  // a locator's box
 *   if (SCREENS) { ... }               // a step that only frames a picture
 */

import type { Locator, Page } from '@playwright/test';

/** Whether this is a review run, which takes the pictures. */
export const SCREENS = Boolean(process.env.E2E_SCREENS);

type PageShot = NonNullable<Parameters<Page['screenshot']>[0]>;
type LocatorShot = NonNullable<Parameters<Locator['screenshot']>[0]>;

/** Saves a screenshot of the page or the element, in a review run only. */
export async function reviewShot(target: Page, options: PageShot): Promise<void>;
export async function reviewShot(target: Locator, options: LocatorShot): Promise<void>;
export async function reviewShot(target: Page | Locator, options: PageShot): Promise<void> {
  if (!SCREENS) return;
  // The overloads above keep a locator to a locator's options.
  if ('goto' in target) await target.screenshot(options);
  else await target.screenshot(options);
}
