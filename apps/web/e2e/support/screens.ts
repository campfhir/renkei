/**
 * why: no test compares a review screenshot with anything, so taking them
 * in every run only cost time. They are taken only in a review run, with
 * `E2E_SCREENS` set (`pnpm --filter renkei e2e:screens`), like the tour
 * walk's `E2E_TOURS`. A spec that needs a picture's bytes (to compare two
 * moments, to measure it) calls `screenshot()` itself.
 *
 * example:
 *   await reviewShot(page, { path, fullPage: true });
 *   await reviewShot(card, { path });  // a locator's box
 *   if (SCREENS) { ... }               // a step that only frames a picture
 */

import type { Locator, Page } from '@playwright/test';

export const SCREENS = Boolean(process.env.E2E_SCREENS);

type PageShot = NonNullable<Parameters<Page['screenshot']>[0]>;
type LocatorShot = NonNullable<Parameters<Locator['screenshot']>[0]>;

export async function reviewShot(target: Page, options: PageShot): Promise<void>;
export async function reviewShot(target: Locator, options: LocatorShot): Promise<void>;
export async function reviewShot(target: Page | Locator, options: PageShot): Promise<void> {
  if (!SCREENS) return;
  // why: both branches make the same call because the overloads above keep a
  // locator to a locator's options.
  if ('goto' in target) await target.screenshot(options);
  else await target.screenshot(options);
}
