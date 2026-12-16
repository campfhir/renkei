/**
 * why: what is in a download (the whole checkout with node_modules, a
 * folder as a zip of only that folder, a file as its own bytes, each named
 * for the browser, a chat's worktree rather than the base clone) is
 * app/api/code/spaces/[spaceId]/archive/route.test.ts's. This file shows
 * only that the browser gets a real download.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import { setUpCode, stageCodeSpace } from './support/code-host';
import { reviewShot } from './support/screens';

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

test('a space downloads as a zip, and the tree offers a folder as one', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  const spaceName = `Downloads space (${tag})`;
  const chatTitle = `Downloads chat (${tag})`;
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
    await page.goto(`/code/${spaceId}`);
    await expect(page.getByRole('heading', { level: 1, name: spaceName })).toBeVisible({
      timeout: 30_000,
    });
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await main.getByRole('menuitem', { name: 'Download offline copy' }).click();
    const dialog = page.getByRole('dialog', { name: 'Download an offline copy' });
    await expect(dialog.getByText(/node_modules/)).toBeVisible();
    const link = dialog.getByRole('link', { name: 'Download zip' });
    // why: the dialog looks at the checkout first (one request; dev-mode's
    // on-demand compile can be slow on a first hit).
    await expect(link).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toContainText('billing-service.zip');
    await shot(page, testInfo, 'code-download-space.png');
    const spaceDownload = page.waitForEvent('download');
    await link.click();
    const whole = await spaceDownload;
    expect(whole.suggestedFilename()).toBe('billing-service.zip');
    expect(await whole.failure()).toBeNull();
    await dialog.getByRole('button', { name: 'Done' }).click();

    await page.goto(`/chat/${chatIds[0]}`);
    const tree = main.getByRole('tree', { name: 'Files' });
    await expect(tree.getByText('package.json')).toBeVisible({ timeout: 30_000 });
    await tree.getByRole('button', { name: 'More for src' }).click();
    const srcMenu = page.getByRole('menu', { name: 'More for src' });
    await expect(srcMenu.getByRole('menuitem', { name: 'Download as zip' })).toBeVisible();
    await shot(page, testInfo, 'code-tree-download-menu.png');

    const { spaceId: bare } = await stageCodeSpace(page.request, {
      name: `Bare space (${tag})`,
      repository: 'acme/billing-service',
      branch: 'main',
      llmModelId: modelId,
    });
    await page.goto(`/code/${bare}`);
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await main.getByRole('menuitem', { name: 'Download offline copy' }).click();
    await expect(dialog.getByTestId('download-not-cloned')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Download zip' })).toHaveCount(0);
  } finally {
    await removeModel(page.request, modelId);
  }
});
