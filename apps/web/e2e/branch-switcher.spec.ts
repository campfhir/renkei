/**
 * why: the modal (branch-switcher.tsx's `BranchPickerModal`, from "Switch
 * branch" in the title bar's overflow menu) is the one picker at every
 * width. The title bar has no reliable room for an inline one: a wide
 * viewport still narrows this column when the code pane sits beside it. The
 * space screen carries no branch picker, or mention of a branch, because it
 * is about the repository as a whole; every chat in a space has its own
 * worktree and so its own switcher.
 *
 * why: a first turn in each chat clones the repository and gives the chat
 * its worktree, as it does for a person. The branch routes themselves are
 * mocked at the browser edge. What the dialog does with each answer is
 * app/(app)/code/_components/branch-switcher.model.test.ts.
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
  activeChatId: string;
  otherChatId: string;
  spaceName: string;
  activeChatTitle: string;
  otherChatTitle: string;
  modelId: string;
}

async function stage(
  page: Page,
  request: import('@playwright/test').APIRequestContext,
  testInfo: TestInfo
): Promise<Ids> {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  const names = {
    spaceName: `Branch switcher space (${tag})`,
    activeChatTitle: `Active chat (${tag})`,
    otherChatTitle: `Other chat (${tag})`,
  };
  const { spaceId, chatIds } = await stageCodeSpace(page.request, {
    name: names.spaceName,
    repository: 'acme/billing-service',
    branch: 'main',
    chats: [names.activeChatTitle, names.otherChatTitle],
    clone: true,
    llmModelId: modelId,
  });
  return { ...names, spaceId, activeChatId: chatIds[0], otherChatId: chatIds[1], modelId };
}

async function mockBranchRoute(page: Page, spaceId: string): Promise<void> {
  await page.route(`**/api/code/spaces/${spaceId}/chats/*/branch`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          branches: [
            { name: 'main', headSha: 'aaaaaaaaaaaa' },
            { name: 'feature/x', headSha: 'bbbbbbbbbbbb' },
          ],
        }),
      });
      return;
    }
    const body: unknown = route.request().postDataJSON();
    const branch =
      body && typeof body === 'object' && 'branch' in body && typeof body.branch === 'string'
        ? body.branch
        : 'feature/x';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ branch }),
    });
  });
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

test.describe('branch switcher', () => {
  let ids: Ids;
  test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
    test.setTimeout(180_000);
    ids = await stage(page, request, testInfo);
  });
  test.afterEach(async ({ page }) => {
    await removeModel(page.request, ids.modelId);
  });

  test('the space screen carries no branch mention; each chat switches its own worktree through its overflow menu', async ({
    page,
  }, testInfo) => {
    // why: the old `mobile` project is gone; its phone width is a resized
    // viewport in desktop-dark.
    const mobile = testInfo.project.name === 'desktop-dark';
    if (mobile) await page.setViewportSize(MOBILE_VIEWPORT);
    await mockBranchRoute(page, ids.spaceId);
    const main = page.getByRole('main');

    await page.goto(`/code/${ids.spaceId}`);
    await expect(page.getByRole('heading', { level: 1, name: ids.spaceName })).toBeVisible();
    const repository = main.locator('section', {
      has: page.getByRole('heading', { level: 2, name: 'Repository' }),
    });
    await expect(repository).toContainText('acme/billing-service');

    await expect(
      repository.getByRole('button').filter({ hasNotText: 'Ask for more space' })
    ).toHaveCount(0);
    await expect(repository.getByText(/main|feature/)).toHaveCount(0);
    await shot(page, testInfo, 'branch-switcher-space-no-mention.png');

    await page.goto(`/chat/${ids.activeChatId}`);
    await expect(page.getByRole('heading', { name: ids.activeChatTitle })).toBeVisible();
    const chatBranch = main.locator('[data-testid="chat-branch"]');
    await expect(chatBranch).toBeVisible();
    await expect(chatBranch).toContainText('renkei/');
    await expect(chatBranch.getByRole('button')).toHaveCount(0);
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Switch branch' }).click();
    const branchModal = page.getByRole('dialog', { name: 'Switch branch' });
    await expect(branchModal.getByRole('option', { name: 'feature/x' })).toBeVisible();
    await shot(page, testInfo, 'branch-switcher-chat-modal.png');
    await branchModal.getByRole('option', { name: 'feature/x' }).click();
    await expect(branchModal).toHaveCount(0);
    await expect(chatBranch).toContainText('feature/x');
    await shot(page, testInfo, 'branch-switcher-chat-switched.png');

    await page.goto(`/chat/${ids.otherChatId}`);
    await expect(page.getByRole('heading', { name: ids.otherChatTitle })).toBeVisible();
    await expect(main.locator('[data-testid="chat-branch"]')).toBeVisible();
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: 'Switch branch' })).toBeVisible();
    await shot(page, testInfo, 'branch-switcher-other-chat.png');
  });
});
