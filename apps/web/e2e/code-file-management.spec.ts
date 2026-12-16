/**
 * why: the rules moved out. What the New file / Rename dialog sends or
 * refuses, the row menu's items, the dimming of everything inside an
 * ignored folder, which ghosts a folder shows and where a move lands are
 * app/(app)/code/_components/repo-tree.model.test.ts; that a trailing "/"
 * makes a folder, a nested path its parents, and a taken name is refused
 * are app/api/code/spaces/[spaceId]/files/route.test.ts.
 *
 * invariant: desktop-dark walks it at a phone's width, through the Code
 * tab. A first turn in the chat clones the repository and gives it its
 * worktree; node_modules is seeded by the stub.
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

interface Ids {
  spaceId: string;
  chatId: string;
  spaceName: string;
  chatTitle: string;
  modelId: string;
}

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

test.describe('code pane file management', () => {
  let ids: Ids;
  test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
    test.setTimeout(180_000);
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const modelId = await setUpCode(page, request, tag);
    const spaceName = `File management space (${tag})`;
    const chatTitle = `File management chat (${tag})`;
    const { spaceId, chatIds } = await stageCodeSpace(page.request, {
      name: spaceName,
      repository: 'acme/billing-service',
      branch: 'main',
      chats: [chatTitle],
      clone: true,
      llmModelId: modelId,
    });
    ids = { spaceId, chatId: chatIds[0], spaceName, chatTitle, modelId };
  });
  test.afterEach(async ({ page }) => {
    await removeModel(page.request, ids.modelId);
  });

  test('new file, delete — a deleted file ghosts in as D, node_modules stays dimmed', async ({
    page,
  }, testInfo) => {
    // why: the phone width the old `mobile` project gave, as a resized viewport on one project.
    const mobile = testInfo.project.name === 'desktop-dark';
    if (mobile) await page.setViewportSize(MOBILE_VIEWPORT);
    const main = page.getByRole('main');

    await page.goto(`/chat/${ids.chatId}`);
    await expect(page.getByRole('heading', { name: ids.chatTitle })).toBeVisible({
      timeout: 30_000,
    });

    if (mobile) {
      const tabs = main.getByRole('tablist', { name: 'Chat or code' });
      await tabs.getByRole('tab', { name: /Code/ }).click();
    }
    const tree = main.getByRole('tree', { name: 'Files' });
    // why: first hit on the tree/files/discard routes in this spec. Dev-mode's
    // on-demand compile can outrun the default assertion timeout.
    await expect(tree.getByText('package.json')).toBeVisible({ timeout: 30_000 });

    const nodeModulesRow = tree.getByRole('button', { name: 'node_modules', exact: true });
    await expect(nodeModulesRow).toBeVisible();
    // invariant: the dimming class sits on the row's own wrapping div, the
    // button's direct parent (its sibling is the per-row "⋯" menu).
    const nodeModulesWrapper = nodeModulesRow.locator('xpath=..');
    await expect(nodeModulesWrapper).toHaveCSS('opacity', '0.5');
    await shot(page, testInfo, 'code-tree-ignored-dimmed.png');

    await main.getByRole('button', { name: 'New file', exact: true }).click();
    const newFileDialog = page.getByRole('dialog', { name: 'New file' });
    await newFileDialog.getByLabel('File name').fill('notes.md');
    await shot(page, testInfo, 'code-tree-new-file-dialog.png');
    await newFileDialog.getByRole('button', { name: 'Create' }).click();
    await expect(newFileDialog).toHaveCount(0);
    // why: a file row's own name is followed by its size ("notes.md 0 B"),
    // so an exact match on the bare name never hits. Anchoring at the start
    // is what distinguishes the row from its own "More for" button.
    await expect(tree.getByRole('button', { name: /^notes\.md/ })).toBeVisible();
    await shot(page, testInfo, 'code-tree-new-file-created.png');

    // invariant: the working tree's changes are marks in the tree, not a
    // separate list, so a deleted tracked file stays as a struck-through "D"
    // ghost row.
    await tree.getByRole('button', { name: 'More for README.md' }).click();
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('menu').getByRole('menuitem', { name: 'Delete' }).click();
    // why: the live row and its ghost both key off README.md's name, and
    // the two refresh independently (the tree's own reload vs. the
    // working-tree marks) and can briefly overlap. So wait for the stale
    // live row, named with its size rather than the ghost's "D" tag, to
    // clear the tree before looking for the ghost that replaces it.
    await expect(tree.getByRole('button', { name: /^README\.md 1 KB$/ })).toHaveCount(0, {
      timeout: 10_000,
    });
    const ghost = tree.getByText('README.md', { exact: true });

    await expect(ghost).toHaveCount(1, { timeout: 10_000 });
    await expect(ghost).toBeVisible();
    await expect(ghost).toHaveCSS('text-decoration-line', 'line-through');
    await expect(tree.getByText('D', { exact: true })).toBeVisible();
    await shot(page, testInfo, 'code-tree-deleted-ghost.png');

    // why: a ghost row has nothing left to open in the editor, so clicking it opens its diff.
    await ghost.click();
    await expect(page.getByRole('dialog', { name: 'Changes to README.md' })).toBeVisible();
  });
});
