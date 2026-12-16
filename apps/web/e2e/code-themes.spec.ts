/**
 * why: the rules are elsewhere. What the screen may do is
 * components/code-themes-editor.model.test.ts; how a theme file is read, a
 * pick resolved and which rule wins is @renkei/user-prefs'
 * code-themes.test.ts; which extensions a fence's language stands for is
 * lib/chat/code-languages.test.ts.
 *
 * invariant: the organization's list is shared by every test on the server.
 * This spec only ever adds a theme named for itself, never changes a default,
 * and takes its theme out again afterwards.
 */

import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { createChat, send } from './support/chat';
import { importedTheme, themeFile, vsCodeTheme } from './support/code-themes';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted } from './support/stub-model';

// why: the organization's themes are an operator's to edit.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PINK = 'rgb(255, 0, 170)';
const GREEN = 'rgb(0, 170, 85)';
const ROSE_PAPER = 'rgb(255, 240, 248)';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function removeOrgTheme(request: APIRequestContext, name: string): Promise<void> {
  const setting = await (await request.get('/api/admin/code-themes')).json();
  const themes = setting.themes.filter((theme: { name: string }) => theme.name !== name);
  if (themes.length === setting.themes.length) return;
  const saved = await request.put('/api/admin/code-themes', { data: { ...setting, themes } });
  expect(saved.ok(), await saved.text()).toBe(true);
}

test('an imported theme file, a person’s pick of it, and a predefined theme colour a reply’s code', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const orgTheme = `Org ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  const chatId = await createChat(page.request, { llmModelId: modelId, title: `Themes ${tag}` });
  await send(
    page.request,
    chatId,
    scripted('Show me the flag', [
      { text: 'Here it is:\n\n```ts\nconst label = "ready";\nconst done = true;\n```\n' },
    ]),
    modelId
  );

  try {
    await page.goto('/admin/settings/general');
    await hydrated(page);
    const orgCard = page.getByRole('region', { name: 'Code themes' });
    const orgDefault = orgCard.getByLabel('Default on light pages');
    const before = await orgDefault.inputValue();
    await orgCard.getByLabel('Theme file').setInputFiles(
      themeFile(
        vsCodeTheme(orgTheme, 'light', {
          background: '#fff0f8',
          keywords: '#0055aa',
          strings: '#ff00aa',
        })
      )
    );
    const imports = orgCard.getByRole('list', { name: 'Themes the organization imported' });
    await expect(imports.getByRole('listitem').filter({ hasText: orgTheme })).toContainText(
      'Light'
    );
    await expect(orgDefault).toHaveValue(before);
    const savedOrg = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/code-themes') && response.request().method() === 'PUT'
    );
    await orgCard.getByRole('button', { name: 'Save themes' }).click();
    expect((await savedOrg).ok()).toBe(true);
    await expect(orgCard.getByText('Saved.')).toBeVisible();

    await orgCard.getByLabel('Theme file').setInputFiles({
      name: 'settings.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ "editor.fontSize": 14 }'),
    });
    await expect(orgCard.getByRole('alert')).toContainText('no token colours');

    await page.goto('/preferences/code');
    await hydrated(page);
    const card = page.getByRole('region', { name: 'Code themes' });
    const onLight = card.getByLabel('On light pages');
    await expect(onLight).toHaveValue('');
    await onLight.selectOption({ label: orgTheme });
    const sample = card.getByLabel('Sample on a light page');
    await expect(sample).toHaveCSS('background-color', ROSE_PAPER);
    await expect(sample.locator('.tk', { hasText: './util' })).toHaveCSS('color', PINK);
    const picked = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences') && response.request().method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await picked).ok()).toBe(true);

    await page.goto(`/chat/${chatId}`);
    const code = page
      .getByRole('main')
      .locator('.chat-markdown:not(.chat-markdown-user) .chat-code pre');
    await expect(code.locator('.tk', { hasText: 'ready' })).toHaveCSS('color', PINK);
    await expect(code).toHaveCSS('background-color', ROSE_PAPER);

    await page.goto('/preferences/code');
    await hydrated(page);
    await onLight.selectOption({ label: 'GitHub Light' });
    await expect(onLight).toHaveValue('builtin:github-light');
    const repicked = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences') && response.request().method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await repicked).ok()).toBe(true);
    await expect(card.getByText('Saved.')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card.getByRole('button', { name: 'Import a theme file' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/chat/${chatId}`);
    await expect(code).toHaveAttribute('data-code-theme', /^builtin:github-light /);
    // invariant: GitHub Light's keyword red, on its white page.
    await expect(code.locator('.tk', { hasText: 'const' }).first()).toHaveCSS(
      'color',
      'rgb(215, 58, 73)'
    );
    await expect(code).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } finally {
    await removeOrgTheme(page.request, orgTheme);
    await removeModel(page.request, modelId);
  }
});

test('a rule for .py draws a reply’s Python in its own theme and leaves the TypeScript alone', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const mine = `Snake ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  const chatId = await createChat(page.request, { llmModelId: modelId, title: `Rules ${tag}` });
  await send(
    page.request,
    chatId,
    scripted('Show me both', [
      {
        text: 'Python:\n\n```python\nlabel = "ready"\n```\n\nTypeScript:\n\n```ts\nconst label = "ready";\n```\n',
      },
    ]),
    modelId
  );

  const staged = await page.request.patch('/api/preferences', {
    data: {
      theme: {
        codeThemes: [
          importedTheme(
            'snake',
            vsCodeTheme(mine, 'light', {
              background: '#f4fff8',
              keywords: '#0055aa',
              strings: '#00aa55',
            })
          ),
        ],
      },
    },
  });
  expect(staged.ok(), await staged.text()).toBe(true);

  try {
    await page.goto('/preferences/code');
    await hydrated(page);
    const card = page.getByRole('region', { name: 'Code themes' });
    await card.getByRole('button', { name: 'Add a rule' }).click();
    const rule = card.getByRole('list', { name: 'By file extension' }).getByRole('listitem');
    await rule.getByLabel('File extensions').fill('.py');
    await rule.getByLabel('On light pages').selectOption({ label: mine });
    const saved = page.waitForRequest(
      (request) => request.url().endsWith('/api/preferences') && request.method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await saved).postDataJSON().theme.codeThemeRules).toEqual([
      { extensions: ['py'], light: 'own:snake', dark: null },
    ]);
    await expect(card.getByText('Saved.')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rule.getByLabel('File extensions')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/chat/${chatId}`);
    const blocks = page
      .getByRole('main')
      .locator('.chat-markdown:not(.chat-markdown-user) .chat-code');
    const python = blocks.filter({ hasText: 'Python' });
    const typescript = blocks.filter({ hasText: 'TypeScript' });
    await expect(python.locator('.tk', { hasText: 'ready' })).toHaveCSS('color', GREEN);
    await expect(python.locator('pre')).toHaveAttribute('data-code-theme', /^own:snake /);

    const usual = typescript.locator('.tk', { hasText: 'ready' });
    await expect(usual).toBeVisible();
    await expect(usual).not.toHaveCSS('color', GREEN);
    await expect(typescript.locator('pre')).not.toHaveAttribute('data-code-theme', /own:snake/);
  } finally {
    await removeModel(page.request, modelId);
  }
});
