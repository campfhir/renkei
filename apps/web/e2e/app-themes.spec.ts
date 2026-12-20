/**
 * App themes: a person picks one of the organization's themes on
 * Preferences › Appearance, sees the page change at once, saves it, and
 * finds the app drawn in it on the next load: the path end to end, a press
 * in, the right request out, the answer drawn. That the list fits a phone
 * is here too.
 *
 * Which theme is ticked, what a pick previews and what Save sends are
 * preferences/theme-form.model.test.ts's; what a theme is, which are
 * refused as hard to read and the stylesheet one becomes are
 * @renkei/user-prefs' app-themes.test.ts's.
 *
 * In a review run (`E2E_SCREENS`) the last test photographs a set of pages
 * in every seeded theme, light and dark, for looking at: a surface a theme
 * does not reach shows there as the one thing that did not change.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { hydrated, settled } from './support/settle';
import { createChat, send } from './support/chat';
import { addStubModel, removeModel } from './support/stub-model';
import { reviewShot, SCREENS } from './support/screens';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

/** The value a CSS variable has on the page right now. */
const variable = (page: Page, name: string) =>
  page.evaluate(
    (variableName) =>
      getComputedStyle(document.documentElement).getPropertyValue(variableName).trim(),
    name
  );

test('a person picks a theme, sees it at once, and keeps it @smoke', async ({
  page,
  person: _person,
}) => {
  const main = page.getByRole('main');
  await page.goto('/preferences/appearance');
  await expect(main.getByRole('heading', { name: 'Appearance', level: 3 })).toBeVisible();
  await hydrated(page);

  // Nobody has picked for this person: the organization's default, Renkei.
  await expect(main.getByRole('radio', { name: /^Organization default/ })).toBeChecked();
  await expect(page.locator('style#app-theme')).toHaveAttribute('data-app-theme', 'renkei');
  const before = await variable(page, '--color-blue-600');

  // The pick is drawn before it is saved.
  await main.locator('label').filter({ hasText: 'Cool blue-greys' }).click();
  await expect(main.getByRole('radio', { name: /^Slate/ })).toBeChecked();
  await expect.poll(() => variable(page, '--color-blue-600')).not.toBe(before);
  expect(await variable(page, '--app-font')).toContain('Geist');

  const saved = page.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().endsWith('/api/preferences')
  );
  await main.getByRole('button', { name: 'Save' }).click();
  expect((await saved).postDataJSON()).toEqual({ theme: { appTheme: 'slate' } });
  await expect(main.getByText('Saved.')).toBeVisible();

  // On the next load the server draws it: no preview, the same colours.
  const picked = await variable(page, '--color-blue-600');
  await page.reload();
  await expect(page.locator('style#app-theme')).toHaveAttribute('data-app-theme', 'slate');
  await expect(page.locator('style#app-theme-preview')).toHaveCount(0);
  expect(await variable(page, '--color-blue-600')).toBe(picked);
  await expect(main.getByRole('radio', { name: /^Slate/ })).toBeChecked();

  // The themes fit a phone: one column, nothing spilling out sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main.getByRole('radio', { name: /^High contrast/ })).toBeAttached();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  ).toBe(false);
});

const THEMES = ['renkei', 'slate', 'stone', 'evergreen', 'graphite', 'plum', 'high-contrast'];

/** Pages that between them show every kind of surface the app has. */
const PAGES: readonly { name: string; path: string; shows?: string }[] = [
  { name: 'home', path: '/' },
  { name: 'appearance', path: '/preferences/appearance' },
  { name: 'preferences', path: '/preferences' },
  { name: 'notifications', path: '/preferences/notifications' },
  { name: 'agents', path: '/agents' },
  { name: 'agent-new', path: '/agents/new' },
  { name: 'connectors', path: '/connectors' },
  { name: 'knowledge', path: '/knowledge' },
  { name: 'files', path: '/files' },
  { name: 'projects', path: '/projects' },
  { name: 'logs', path: '/logs' },
  { name: 'usage', path: '/utilization' },
  { name: 'admin-settings', path: '/admin/settings/general' },
  { name: 'admin-models', path: '/admin/llm-models' },
  { name: 'admin-connectors', path: '/admin/connectors' },
  { name: 'admin-usage', path: '/admin/usage' },
];

test('every seeded theme, light and dark, across the app', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(!SCREENS, 'pictures for a person to look at: a review run only');
  test.setTimeout(900_000);
  const only = process.env.E2E_THEMES?.split(',');
  const tag = `${testInfo.project.name}-themes-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: 'Quarterly review notes',
    });
    await send(page.request, chatId, 'Summarise the open items from the quarterly review.');
    const pages = [
      ...PAGES,
      { name: 'chat', path: `/chat/${chatId}`, shows: 'Summarise the open items' },
    ];
    for (const theme of THEMES.filter((id) => !only || only.includes(id))) {
      const patched = await page.request.patch('/api/preferences', {
        data: { theme: { appTheme: theme, mode: 'auto' } },
      });
      expect(patched.ok()).toBe(true);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        for (const entry of pages) {
          await page.goto(entry.path);
          await expect(page.locator('style#app-theme')).toHaveAttribute('data-app-theme', theme);
          await hydrated(page);
          if (entry.shows) await expect(page.getByText(entry.shows).first()).toBeVisible();
          await settled(page);
          await reviewShot(page, {
            path: path.join(
              import.meta.dirname,
              '..',
              'test-results',
              'screens',
              'themes',
              `${theme}-${scheme}`,
              `${entry.name}.png`
            ),
          });
        }
      }
    }
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('an operator makes a theme from a copy, saves it, and takes it away again', async ({
  page,
  person: _person,
}, testInfo) => {
  // The themes are the organization's: this one is this test's own, by
  // name, and is deleted through the same screen before the test ends.
  const mine = `Dusk ${testInfo.project.name}-${randomUUID().slice(0, 6)}`.slice(0, 40);
  const main = page.getByRole('main');
  const editor = main.getByRole('region', { name: 'App themes' });
  await page.goto('/admin/settings/general#app-themes');
  await expect(editor.getByRole('heading', { name: 'App themes' })).toBeVisible();
  await hydrated(page);

  const slate = editor
    .getByRole('listitem')
    .filter({ has: page.getByText('Slate', { exact: true }) });
  await slate.getByRole('button', { name: 'Copy' }).click();
  const panel = editor.getByTestId('app-theme-panel');
  await expect(panel.getByLabel('Name')).toHaveValue('Slate copy');
  await panel.getByLabel('Name').fill(mine);
  await panel.getByLabel('Corners').fill('2');
  await reviewShot(editor, {
    path: path.join(import.meta.dirname, '..', 'test-results', 'screens', 'themes', 'editor.png'),
  });

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/api/admin/app-themes')
  );
  await editor.getByRole('button', { name: 'Save themes' }).click();
  const kept: { themes: { name: string; radius: number }[]; default: string } = await (
    await saved
  ).json();
  expect(kept.themes.find((theme) => theme.name === mine)?.radius).toBe(2);
  expect(kept.default).toBe('renkei');
  await expect(editor.getByText('Saved.')).toBeVisible();

  // A person is offered it at once.
  await page.goto('/preferences/appearance');
  await expect(main.getByRole('radio', { name: new RegExp(`^${mine}`) })).toBeAttached();

  // And it goes the way it came.
  await page.goto('/admin/settings/general#app-themes');
  await hydrated(page);
  const gone = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/api/admin/app-themes')
  );
  await editor.getByRole('button', { name: `Delete ${mine}` }).click();
  await editor.getByRole('button', { name: 'Save themes' }).click();
  expect((await gone).ok()).toBe(true);
  await expect(editor.getByRole('listitem').filter({ hasText: mine })).toHaveCount(0);
});
