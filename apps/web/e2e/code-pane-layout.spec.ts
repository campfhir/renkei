/**
 * The code pane's layout at desktop width: the file tree's handle drags it
 * wider and narrower, stops before the editor falls under its minimum, and
 * the width is kept across a reload; and when the open files' tabs no longer
 * fit their row, an overflow button lists every open file and opens the one
 * picked. What the widths and keys mean is
 * app/(app)/code/_components/pane-layout.model.test.ts; this walks the
 * handle and the button in a real browser.
 */

import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import { setUpCode, stageCodeProject } from './support/code-host';
import { hydrated } from './support/settle';

// The stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

let chatId = '';
let chatTitle = '';
let modelId = '';

test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  modelId = await setUpCode(page, request, tag);
  chatTitle = `Pane layout chat (${tag})`;
  const staged = await stageCodeProject(page.request, {
    name: `Pane layout project (${tag})`,
    repository: 'acme/billing-service',
    branch: 'main',
    chats: [chatTitle],
    clone: true,
    llmModelId: modelId,
  });
  chatId = staged.chatIds[0];
});

test.afterEach(async ({ page }) => {
  await removeModel(page.request, modelId);
});

async function openPane(page: Page, ratio?: number): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  if (ratio !== undefined) {
    // A narrower code pane, so a few tabs fill its row.
    await page.addInitScript(
      (value) => localStorage.setItem('code-pane:ratio', value),
      String(ratio)
    );
  }
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { name: chatTitle })).toBeVisible({ timeout: 30_000 });
  await hydrated(page);
  await expect(
    page.getByRole('main').getByRole('tree', { name: 'Files' }).getByText('package.json')
  ).toBeVisible({ timeout: 30_000 });
}

const widthOf = async (locator: Locator) => (await locator.boundingBox())?.width ?? 0;

async function dragHandle(page: Page, handle: Locator, toX: number): Promise<void> {
  const box = await handle.boundingBox();
  if (!box) throw new Error('The resize handle is not on screen.');
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(toX, box.y + 100, { steps: 8 });
  await page.mouse.up();
}

test('the file tree is resized by its handle, within limits, and remembered', async ({ page }) => {
  await openPane(page);
  const main = page.getByRole('main');
  const tree = main.getByTestId('pane-tree').filter({ visible: true });
  const handle = main.getByRole('separator', { name: 'Resize the file tree' });
  const before = await widthOf(tree);

  // Wider: dragging right grows the tree.
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error('The resize handle is not on screen.');
  await dragHandle(page, handle, handleBox.x + 120);
  await expect.poll(() => widthOf(tree)).toBeGreaterThan(before + 80);

  // Narrower than its minimum is not allowed.
  const grown = await handle.boundingBox();
  if (!grown) throw new Error('The resize handle is not on screen.');
  await dragHandle(page, handle, 0);
  await expect.poll(() => widthOf(tree)).toBeLessThan(170);
  await expect.poll(() => widthOf(tree)).toBeGreaterThanOrEqual(160);

  // Dragged as far right as it goes, the editor still keeps its minimum.
  const small = await handle.boundingBox();
  if (!small) throw new Error('The resize handle is not on screen.');
  await dragHandle(page, handle, 1400);
  await expect.poll(() => widthOf(tree)).toBeGreaterThan(300);
  const editorWidth = await tree.evaluate((element) => {
    const column = element.parentElement?.lastElementChild;
    return column ? column.getBoundingClientRect().width : 0;
  });
  expect(editorWidth).toBeGreaterThanOrEqual(320);

  // The keyboard moves it too, and the width is kept on a reload.
  await handle.focus();
  const wide = await widthOf(tree);
  await page.keyboard.press('Home');
  await expect.poll(() => widthOf(tree)).toBeLessThan(wide);
  await page.keyboard.press('ArrowRight');
  const kept = 160 + 16;
  await expect.poll(() => widthOf(tree)).toBe(kept);
  await page.reload();
  await hydrated(page);
  await expect(main.getByTestId('pane-tree').filter({ visible: true })).toBeVisible();
  await expect
    .poll(async () =>
      Math.abs((await widthOf(main.getByTestId('pane-tree').filter({ visible: true }))) - kept)
    )
    .toBeLessThanOrEqual(1);
});

test('open files that no longer fit their row get an overflow button', async ({ page }) => {
  await openPane(page, 0.55);
  const main = page.getByRole('main');
  const tree = main.getByRole('tree', { name: 'Files' });
  const tabs = main.getByRole('tablist', { name: 'Open files' });
  const overflow = main.getByRole('button', { name: /^All open files/ });

  // One file open fits: no button.
  await tree.getByRole('button', { name: /^package\.json/ }).click();
  await expect(tabs.getByRole('tab', { name: /package\.json/ })).toBeVisible();
  await expect(overflow).toHaveCount(0);

  // More files than the row holds.
  await tree.getByRole('button', { name: /^README\.md/ }).click();
  await tree.getByRole('button', { name: /^src$/ }).click();
  await tree.getByRole('button', { name: /^notebooks$/ }).click();
  await tree.getByRole('button', { name: /^revenue\.ipynb/ }).click();
  for (const file of ['billing.ts', 'index.ts']) {
    await tree.getByRole('button', { name: new RegExp(`^${file.replace('.', '\\.')}`) }).click();
  }
  await expect(overflow).toBeVisible();

  // The menu names every open file; picking one makes it the active tab.
  await overflow.click();
  // The menu is on the page body, not inside the pane, and stays in the viewport.
  const menu = page.getByRole('menu', { name: 'Open files' });
  const box = await menu.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error('The menu is not on screen.');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(await menu.evaluate((element) => element.parentElement === document.body)).toBe(true);
  await expect(menu.getByRole('menuitem')).toHaveCount(5);
  await menu.getByRole('menuitem', { name: 'package.json' }).click();
  await expect(menu).toHaveCount(0);
  await expect(tabs.getByRole('tab', { selected: true })).toContainText('package.json');
  await expect(tabs.getByRole('tab', { selected: true })).toBeInViewport();

  // The button opens and closes it, and so does Escape, giving the focus back.
  await overflow.click();
  await expect(menu).toBeVisible();
  await overflow.click();
  await expect(menu).toHaveCount(0);
  await overflow.click();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('under the pane’s minimum, the code and chat split into tabs', async ({ page }) => {
  // A saved ratio too small for the tree and editor is held at their minimum.
  await openPane(page, 0.25);
  const main = page.getByRole('main');
  const handle = main.getByRole('separator', { name: 'Resize the file tree' });
  await expect(handle).toBeVisible();
  const paneWidth = await main
    .getByTestId('pane-tree')
    .filter({ visible: true })
    .evaluate((element) => {
      return element.parentElement?.parentElement?.getBoundingClientRect().width ?? 0;
    });
  expect(paneWidth).toBeGreaterThanOrEqual(484);

  // A frame too narrow for the pane and the chat together: Chat and Code tabs.
  await page.setViewportSize({ width: 1100, height: 800 });
  const tabs = main.getByRole('tablist', { name: 'Chat or code' });
  await expect(tabs).toBeVisible();
  await expect(handle).toHaveCount(0);
  await tabs.getByRole('tab', { name: /Code/ }).click();
  await expect(main.getByRole('tree', { name: 'Files' })).toBeVisible();
});
