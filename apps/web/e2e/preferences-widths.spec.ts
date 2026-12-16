/**
 * why: Notifications is the long section, so it is the one measured: each
 * connector's kinds of action open as a table, a row per kind and a column
 * per channel.
 *
 * why: which section a path is, the groups, and the overview's lines are
 * preferences/preferences-nav.model.test.ts's.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const WIDTHS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'ultrawide', width: 2560, height: 1200 },
];

/**
 * invariant: below this width the app's menu becomes a drawer, and
 * Preferences' sidebar a section list.
 */
const WIDE = 1024;

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      name
    ),
    fullPage: true,
  });
}

const overflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

for (const size of WIDTHS) {
  test(`preferences at ${size.name} (${size.width}px)`, async ({
    page,
    person: _person,
  }, testInfo) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const main = page.getByRole('main');
    const sidebar = main.getByRole('navigation', { name: 'Preferences sections' });

    await page.goto(`/preferences`);
    await expect(main.getByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible();
    for (const group of ['General', 'Tools & automation', 'Notifications', 'Account']) {
      await expect(main.getByRole('heading', { level: 2, name: group })).toBeVisible();
    }
    // why: the person's own state is looked at, not the organization's: the
    // locked list is shared.
    await expect(main.getByRole('link', { name: /^Chats/ }).last()).toContainText(
      'Never archived automatically'
    );
    expect(await overflows(page)).toBe(false);
    await shot(page, testInfo, `prefs-${size.name}-sections.png`);

    if (size.width >= WIDE) {
      await sidebar.getByRole('link', { name: 'Notifications', exact: true }).click();
      await expect(page).toHaveURL(/\/preferences\/notifications$/);
      await expect(
        sidebar.getByRole('link', { name: 'Notifications', exact: true })
      ).toHaveAttribute('aria-current', 'page');

      await expect(sidebar.getByRole('link', { name: 'Pop-ups' })).toHaveAttribute(
        'href',
        '#notify-popups'
      );
    } else {
      await expect(sidebar).toBeHidden();
      await main.getByRole('link', { name: /^Notifications/ }).click();
      await expect(page).toHaveURL(/\/preferences\/notifications$/);
      await expect(main.getByRole('link', { name: 'Preferences', exact: true })).toBeVisible();
      await expect(
        main.getByRole('navigation', { name: 'Notification cards' }).getByRole('link', {
          name: 'Pop-ups',
        })
      ).toBeVisible();
    }

    const group = main.getByRole('region', { name: 'Notifications' });
    await expect(group.getByRole('heading', { name: 'Bot tasks' })).toBeVisible();
    await expect(group.getByRole('heading', { name: 'Things your bots do' })).toBeVisible();
    await expect(group.getByRole('heading', { name: 'Pop-ups' })).toBeVisible();

    const measure = async (connector: string) => {
      await main.locator('details', { hasText: connector }).first().locator('summary').click();
      return page.evaluate(() => {
        const rows = [...document.querySelectorAll('details[open] table tbody tr')];
        // why: a table wider than a phone scrolls inside its own region (the
        // table's parent), so that region is what must fit.
        const regions = [...document.querySelectorAll('details[open] table')].map(
          (table) => table.parentElement
        );
        return {
          rows: rows.length,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
          clipped: regions.some(
            (region) => (region?.getBoundingClientRect().right ?? 0) > window.innerWidth + 1
          ),
        };
      });
    };

    const jira = await measure('Jira');
    expect(jira.rows).toBeGreaterThanOrEqual(4);
    expect(jira.overflow).toBe(false);
    expect(jira.clipped).toBe(false);
    await main.locator('details', { hasText: 'Jira' }).first().locator('summary').click();

    const webex = await measure('WebEx');
    expect(webex.rows).toBeGreaterThan(0);
    expect(webex.overflow).toBe(false);
    expect(webex.clipped).toBe(false);
    await main.locator('details', { hasText: 'WebEx' }).first().locator('summary').click();
    await shot(page, testInfo, `prefs-${size.name}.png`);

    await page.goto(`/preferences/agents`);
    await expect(main.getByRole('region', { name: 'Runs without asking' })).toBeVisible();
    expect(await overflows(page)).toBe(false);
    await page.goto(`/preferences/code`);
    await expect(main.getByRole('region', { name: 'High risk in Auto mode' })).toBeVisible();
    expect(await overflows(page)).toBe(false);
    await shot(page, testInfo, `prefs-${size.name}-code.png`);
  });
}
