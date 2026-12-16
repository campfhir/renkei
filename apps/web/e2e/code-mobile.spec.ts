/**
 * why: a resized Chromium viewport, not a device project (AGENTS.md). The
 * desktop paths are code-uploads.spec.ts and code-downloads.spec.ts.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import { setUpCode, stageCodeSpace } from './support/code-host';
import { reviewShot } from './support/screens';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

// why: the stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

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
    fullPage: false,
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
}

test('a phone: Download, Add files, the indicator, the tree menu and # completions', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  await page.setViewportSize(MOBILE_VIEWPORT);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  const spaceName = `Phone space (${tag})`;
  const chatTitle = `Phone chat (${tag})`;
  const { spaceId, chatIds } = await stageCodeSpace(page.request, {
    name: spaceName,
    repository: 'acme/billing-service',
    branch: 'main',
    chats: [chatTitle],
    clone: true,
    llmModelId: modelId,
  });
  const main = page.getByRole('main');

  try {
    await page.goto(`/code/${spaceId}?tab=repository`);
    await expect(page.getByRole('heading', { level: 1, name: spaceName })).toBeVisible({
      timeout: 30_000,
    });
    await expect(main.getByRole('heading', { level: 2, name: 'Environment' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-space.png');
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await shot(page, testInfo, 'phone-code-space-menu.png');
    await main.getByRole('menuitem', { name: 'Download offline copy' }).click();
    const downloadDialog = page.getByRole('dialog', { name: 'Download an offline copy' });
    await expect(downloadDialog.getByRole('link', { name: 'Download zip' })).toBeVisible({
      timeout: 30_000,
    });
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-download.png');
    await downloadDialog.getByRole('button', { name: 'Done' }).click();

    await page.goto(`/chat/${chatIds[0]}`);
    await expect(page.getByRole('heading', { name: chatTitle })).toBeVisible({ timeout: 30_000 });
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await shot(page, testInfo, 'phone-code-chat-more.png');
    await main.getByRole('menuitem', { name: 'Add files' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add files' });
    await dialog.getByLabel('Folder (optional)').fill('docs');
    await dialog.locator('input[type="file"]').setInputFiles(
      Array.from({ length: 8 }, (_, index) => ({
        name: `page-${index + 1}.md`,
        mimeType: 'text/markdown',
        buffer: index === 2 ? Buffer.alloc(0) : Buffer.from(`# Page ${index + 1}\n`),
      }))
    );
    await expect(
      dialog.getByRole('list', { name: 'Files to add' }).getByRole('listitem')
    ).toHaveCount(8);

    const addButton = dialog.getByRole('button', { name: 'Add to repository (8)' });
    await expect(addButton).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-add-files-picked.png');

    // why: one upload is held back so the batch stays on the indicator afterwards.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // why: the upload goes in pieces, and the address goes on to say where the piece starts.
    await page.route('**/files?path=docs%2Fpage-8.md*', async (route) => {
      await held;
      await route.continue();
    });
    await addButton.click();
    const table = dialog.getByTestId('upload-table');
    const rowOf = (name: string) => table.getByRole('listitem').filter({ hasText: name });
    await expect(rowOf('docs/page-1.md')).toContainText('Added');
    await expect(rowOf('docs/page-3.md')).toContainText('Failed');
    await expect(rowOf('docs/page-8.md')).toContainText('%');
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeInViewport();
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-add-files-table.png');
    await dialog.getByRole('button', { name: 'Done' }).click();

    const indicator = main.getByTestId('upload-indicator');
    // invariant: on a phone the indicator shows the count alone; the words are its name.
    await expect(indicator).toHaveText(/^\d\/8$/);
    await expect(indicator).toHaveAccessibleName(/Uploading \d of 8/);
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-upload-indicator.png');
    await indicator.click();
    const uploads = page.getByRole('dialog', { name: 'Uploads' });
    await expect(uploads.getByRole('button', { name: 'Stop' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-uploads-dialog.png');
    release();
    await expect(uploads.getByText('7 of 8 uploaded · 1 failed')).toBeVisible();
    await uploads.getByRole('button', { name: 'Dismiss' }).click();
    await expect(uploads).toHaveCount(0);
    await page.unroute('**/files?path=docs%2Fpage-8.md');

    await main
      .getByRole('tablist', { name: 'Chat or code' })
      .getByRole('tab', { name: /Code/ })
      .click();
    const tree = main.getByRole('tree', { name: 'Files' });
    await tree.getByRole('button', { name: 'docs', exact: true }).click();
    await expect(tree.getByRole('button', { name: /^page-8\.md/ })).toBeVisible();
    await tree.getByRole('button', { name: 'More for docs' }).click();
    const menu = page.getByRole('menu', { name: 'More for docs' });
    await expect(menu.getByRole('menuitem', { name: 'Download as zip' })).toBeVisible();
    await expect(menu).toHaveCSS('opacity', '1');
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-tree-menu.png');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await main
      .getByRole('tablist', { name: 'Chat or code' })
      .getByRole('tab', { name: /Chat/ })
      .click();
    const message = main.getByRole('textbox', { name: 'Message' });
    await message.click();
    await message.pressSequentially('Check #pag');
    const listbox = page.getByRole('listbox', { name: 'Files matching' });
    await expect(listbox.getByRole('option')).toHaveCount(7);
    await expect(listbox).toHaveAttribute('data-placement', 'above');
    await expectNoHorizontalOverflow(page);
    await shot(page, testInfo, 'phone-code-completions.png');
    await message.press('Enter');
    await expect(message).toHaveValue('Check #docs/page-1.md ');
  } finally {
    await removeModel(page.request, modelId);
  }
});
