/**
 * Code themes end to end: an administrator adds a theme to the
 * organization's list on Settings › General; a person picks it for light
 * pages on Preferences › Code projects and a reply's code is drawn in it;
 * the person then makes a theme of their own from it, changes a colour,
 * and the reply follows. What the editor may do — names, defaults, what
 * Save sends, what a deleted theme falls back to — is
 * components/code-themes-editor.model.test.ts; how a pick is resolved is
 * @renkei/user-prefs' code-themes.test.ts.
 *
 * A second path gives one extension a theme of its own: a rule for `.py`
 * on the same card, after which a reply's Python block is drawn in the
 * rule's theme and its TypeScript block in the usual one. Which rule
 * wins, and what a rule may hold, are the same two test files'; which
 * extensions a fence's language stands for is
 * lib/chat/code-languages.test.ts.
 *
 * The organization's list is shared by every test on the server: this
 * spec only ever adds a theme named for itself, never changes a default,
 * and takes its theme out again afterwards.
 */

import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted } from './support/stub-model';

// The organization's themes are an operator's to edit.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PINK = 'rgb(255, 0, 170)';
const GREEN = 'rgb(0, 170, 85)';

/** Nothing on the page is wider than the window. */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Take this spec's theme out of the organization's list, leaving the rest as it is. */
async function removeOrgTheme(request: APIRequestContext, name: string): Promise<void> {
  const setting = await (await request.get('/api/admin/code-themes')).json();
  const themes = setting.themes.filter((theme: { name: string }) => theme.name !== name);
  if (themes.length === setting.themes.length) return;
  const saved = await request.put('/api/admin/code-themes', { data: { ...setting, themes } });
  expect(saved.ok(), await saved.text()).toBe(true);
}

test('an organization theme, a person’s pick, and a theme of their own colour a reply’s code', async ({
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
    // ── An administrator adds a light theme to the organization's list,
    //    with booleans in a colour of its own; the default stays as it is ──
    await page.goto('/admin/settings/general');
    await hydrated(page);
    const orgCard = page.getByRole('region', { name: 'Code themes' });
    await expect(orgCard.getByLabel('Default on light pages')).toHaveValue('org:renkei-light');
    await orgCard.getByRole('button', { name: 'New light theme' }).click();
    await orgCard.getByLabel('Name', { exact: true }).fill(orgTheme);
    await orgCard.getByLabel(/^Booleans and constants/).fill('#ff00aa');
    // The sample beside the colours is drawn in them before anything is saved.
    const editing = orgCard.locator('[data-code-theme-editing]');
    await expect(editing.locator('.hljs-literal', { hasText: 'true' }).first()).toHaveCSS(
      'color',
      PINK
    );
    await expect(orgCard.getByLabel('Default on light pages')).toHaveValue('org:renkei-light');
    const savedOrg = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/code-themes') && response.request().method() === 'PUT'
    );
    await orgCard.getByRole('button', { name: 'Save themes' }).click();
    expect((await savedOrg).ok()).toBe(true);
    await expect(orgCard.getByText('Saved.')).toBeVisible();

    // ── The person is offered it, picks it for light pages, and saves ──
    await page.goto('/preferences/code');
    await hydrated(page);
    const card = page.getByRole('region', { name: 'Code themes' });
    const onLight = card.getByLabel('On light pages');
    await expect(onLight).toHaveValue('');
    await onLight.selectOption({ label: orgTheme });
    const picked = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences') && response.request().method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await picked).ok()).toBe(true);

    // ── A reply's code is drawn in the organization's theme ──
    await page.goto(`/chat/${chatId}`);
    const code = page
      .getByRole('main')
      .locator('.chat-markdown:not(.chat-markdown-user) .chat-code');
    await expect(code.locator('.hljs-literal', { hasText: 'true' })).toHaveCSS('color', PINK);

    // ── A theme of the person's own starts from the one in use, is picked
    //    as it is made, and changes one colour ──
    await page.goto('/preferences/code');
    await hydrated(page);
    await card.getByRole('button', { name: 'New light theme' }).click();
    await card.getByLabel('Name', { exact: true }).fill(`Mine ${tag}`);
    await card.getByLabel(/^Strings/).fill('#00aa55');
    await expect(onLight.locator('option:checked')).toHaveText(`Mine ${tag} (yours)`);
    const made = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences') && response.request().method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await made).ok()).toBe(true);
    await expect(card.getByText('Saved.')).toBeVisible();

    // A phone's width: the editor, open on a theme, fits.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card.getByLabel(/^Strings/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/chat/${chatId}`);
    await expect(code.locator('.hljs-string', { hasText: 'ready' })).toHaveCSS('color', GREEN);
    // The booleans came along from the organization's theme it was made from.
    await expect(code.locator('.hljs-literal', { hasText: 'true' })).toHaveCSS('color', PINK);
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
  // A light theme of the person's own, strings in green, picked for nothing yet.
  const staged = await page.request.patch('/api/preferences', {
    data: {
      theme: {
        codeThemes: [{ id: 'snake', name: mine, scheme: 'light', colors: { strings: '#00aa55' } }],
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
    await rule.getByLabel('On light pages').selectOption({ label: `${mine} (yours)` });
    const saved = page.waitForRequest(
      (request) => request.url().endsWith('/api/preferences') && request.method() === 'PATCH'
    );
    await card.getByRole('button', { name: 'Save themes' }).click();
    expect((await saved).postDataJSON().theme.codeThemeRules).toEqual([
      { extensions: ['py'], light: 'own:snake', dark: null },
    ]);
    await expect(card.getByText('Saved.')).toBeVisible();

    // A phone's width: the rule's fields stack and fit.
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
    await expect(python.locator('.hljs-string')).toHaveCSS('color', GREEN);
    await expect(typescript.locator('.hljs-string')).toBeVisible();
    await expect(typescript.locator('.hljs-string')).not.toHaveCSS('color', GREEN);
  } finally {
    await removeModel(page.request, modelId);
  }
});
