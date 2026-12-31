/**
 * App themes: a person picks one of the organization's colour themes on
 * Preferences › Appearance, and apart from it a font and a spacing, sees
 * the page change at once, saves them, and finds the app drawn in them on
 * the next load: the path end to end, a press
 * in, the right request out, the answer drawn. That the list fits a phone
 * is here too.
 *
 * Which theme is ticked, what a pick previews and what Save sends are
 * preferences/theme-form.model.test.ts's; what a theme is, which are
 * refused as hard to read and the stylesheet one becomes are
 * @renkei/user-prefs' app-themes.test.ts's.
 *
 * In a review run (`E2E_SCREENS`) the last test photographs a set of pages
 * in every seeded theme, light and dark, and a few in every font and
 * spacing, for looking at: a surface a theme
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

test('a person picks a theme, a font and a spacing, sees each at once, and keeps them @smoke', async ({
  page,
  person: _person,
}) => {
  const main = page.getByRole('main');
  await page.goto('/preferences/appearance');
  await expect(main.getByRole('heading', { name: 'Appearance', level: 3 })).toBeVisible();
  await hydrated(page);

  const themes = main.getByRole('group', { name: 'Theme' });
  const fonts = main.getByRole('group', { name: 'Font' });
  const spacings = main.getByRole('group', { name: 'Spacing' });

  // Nobody has picked for this person: the organization's default, Renkei, is ticked.
  await expect(themes.getByRole('radio', { name: /^Renkei/ })).toBeChecked();
  await expect(page.locator('style#app-theme')).toHaveAttribute('data-app-theme', 'renkei');
  const before = await variable(page, '--color-blue-600');
  const fontBefore = await variable(page, '--app-font');

  // The pick is drawn before it is saved, and moves the colours alone.
  await themes.locator('label').filter({ hasText: 'Cool blue-greys' }).click();
  await expect(themes.getByRole('radio', { name: /^Slate/ })).toBeChecked();
  await expect.poll(() => variable(page, '--color-blue-600')).not.toBe(before);
  expect(await variable(page, '--app-font')).toBe(fontBefore);
  expect(await variable(page, '--app-scale')).toBe('1');

  // A font and a spacing are picks of their own.
  const slate = await variable(page, '--color-blue-600');
  await fonts
    .locator('label')
    .filter({ hasText: /^Geist/ })
    .click();
  await expect.poll(() => variable(page, '--app-font')).toContain('Geist');
  await spacings
    .locator('label')
    .filter({ hasText: /^Compact/ })
    .click();
  await expect.poll(() => variable(page, '--app-scale')).toBe('0.9375');
  expect(await variable(page, '--color-blue-600')).toBe(slate);

  const saved = page.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().endsWith('/api/preferences')
  );
  await main.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).postDataJSON()).toEqual({
    theme: { appTheme: 'slate', appFont: 'geist', appDensity: 'compact' },
  });
  await expect(main.getByText('Saved.')).toBeVisible();

  // On the next load the server draws all three: no preview, the same colours.
  await page.reload();
  const drawn = page.locator('style#app-theme');
  await expect(drawn).toHaveAttribute('data-app-theme', 'slate');
  await expect(drawn).toHaveAttribute('data-app-font', 'geist');
  await expect(drawn).toHaveAttribute('data-app-density', 'compact');
  await expect(page.locator('style#app-theme-preview')).toHaveCount(0);
  expect(await variable(page, '--color-blue-600')).toBe(slate);
  await expect(themes.getByRole('radio', { name: /^Slate/ })).toBeChecked();
  await expect(fonts.getByRole('radio', { name: /^Geist/ })).toBeChecked();

  // The themes fit a phone: one column, nothing spilling out sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(themes.getByRole('radio', { name: /^High contrast/ })).toBeAttached();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  ).toBe(false);
});

const FONTS = ['standard', 'geist', 'inter', 'system', 'humanist', 'serif'];
const SPACINGS = ['compact', 'comfortable', 'spacious', 'large'];
const THEMES = ['renkei', 'slate', 'sand', 'evergreen', 'graphite', 'plum', 'high-contrast'];

/** Pages that between them show every kind of surface the app has. */
const PAGES: readonly { name: string; path: string; shows?: string }[] = [
  { name: 'home', path: '/' },
  { name: 'appearance', path: '/preferences/appearance' },
  { name: 'preferences', path: '/preferences' },
  { name: 'notifications', path: '/preferences/notifications' },
  { name: 'agents', path: '/agents' },
  { name: 'agent-new', path: '/agents/new' },
  { name: 'connectors', path: '/preferences/connectors' },
  { name: 'library', path: '/library' },
  { name: 'files', path: '/files' },
  { name: 'projects', path: '/projects' },
  { name: 'logs', path: '/activity/log' },
  { name: 'usage', path: '/activity' },
  { name: 'admin-settings', path: '/admin/settings/general' },
  { name: 'admin-models', path: '/admin/llm-models' },
  { name: 'admin-connectors', path: '/admin/connectors' },
  { name: 'admin-usage', path: '/admin/usage' },
];

test('every seeded theme, light and dark, across the app, and every font and spacing', async ({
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
    const shot = async (entry: (typeof pages)[number], folder: string) => {
      await page.goto(entry.path);
      await hydrated(page);
      if (entry.shows) await expect(page.getByText(entry.shows).first()).toBeVisible();
      await settled(page);
      await reviewShot(page, {
        fullPage: entry.name === 'appearance',
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          'themes',
          folder,
          `${entry.name}.png`
        ),
      });
    };
    const pick = async (theme: Record<string, string | null>) => {
      const patched = await page.request.patch('/api/preferences', { data: { theme } });
      expect(patched.ok()).toBe(true);
    };
    for (const theme of THEMES.filter((id) => !only || only.includes(id))) {
      await pick({ appTheme: theme, appFont: null, appDensity: null, mode: 'auto' });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        for (const entry of pages) await shot(entry, `${theme}-${scheme}`);
      }
    }
    // A font and a spacing each on their own, under the default theme.
    const few = pages.filter((entry) => ['appearance', 'chat', 'agents'].includes(entry.name));
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    for (const font of FONTS) {
      await pick({ appTheme: null, appFont: font, appDensity: null });
      for (const entry of few) await shot(entry, `font-${font}`);
    }
    for (const spacing of SPACINGS) {
      await pick({ appTheme: null, appFont: null, appDensity: spacing });
      for (const entry of few) await shot(entry, `spacing-${spacing}`);
    }
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('an operator makes a theme from a copy and a font from a file, saves them, and takes them away again', async ({
  page,
  person: _person,
}, testInfo) => {
  // The themes and fonts are the organization's: these are this test's
  // own, by name, and are deleted through the same screen before the test ends.
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const mine = `Dusk ${tag}`.slice(0, 40);
  const myFont = `Plex ${tag}`.slice(0, 40);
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
  // A font is a JSON file, imported whole.
  await editor.getByLabel('Font file').setInputFiles({
    name: 'plex.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ name: myFont, sans: ['IBM Plex Sans', 'sans-serif'], mono: ['monospace'] })
    ),
  });
  await expect(
    editor.getByTestId('app-fonts').getByRole('listitem').filter({ hasText: myFont })
  ).toBeVisible();
  await reviewShot(editor, {
    path: path.join(import.meta.dirname, '..', 'test-results', 'screens', 'themes', 'editor.png'),
  });

  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/api/admin/app-themes')
  );
  await editor.getByRole('button', { name: 'Save themes' }).click();
  const kept: {
    themes: { name: string }[];
    fonts: { name: string; sans: string[] }[];
    default: string;
  } = await (await saved).json();
  expect(kept.themes.map((theme) => theme.name)).toContain(mine);
  expect(kept.fonts.find((font) => font.name === myFont)?.sans).toEqual([
    'IBM Plex Sans',
    'sans-serif',
  ]);
  expect(kept.default).toBe('renkei');
  await expect(editor.getByText('Saved.')).toBeVisible();

  // A person is offered it at once.
  await page.goto('/preferences/appearance');
  await expect(main.getByRole('radio', { name: new RegExp(`^${mine}`) })).toBeAttached();
  await expect(main.getByRole('radio', { name: new RegExp(`^${myFont}`) })).toBeAttached();

  // And it goes the way it came.
  await page.goto('/admin/settings/general#app-themes');
  await hydrated(page);
  const gone = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/api/admin/app-themes')
  );
  await editor.getByRole('button', { name: `Delete ${mine}` }).click();
  await editor.getByRole('button', { name: `Delete ${myFont}` }).click();
  await editor.getByRole('button', { name: 'Save themes' }).click();
  expect((await gone).ok()).toBe(true);
  await expect(editor.getByRole('listitem').filter({ hasText: tag })).toHaveCount(0);
});
