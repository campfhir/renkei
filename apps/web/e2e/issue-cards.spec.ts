/**
 * why: the cards' data is Jira's and GitHub's, fetched server-side by
 * …/chats/[chatId]/issues, and Jira's stand-in in the sandbox stub reads no
 * issues. So the browser's request to that route is answered with page.route,
 * as space-pulls-commits.spec.ts does for its GitHub-backed routes.
 *
 * why: the rules are elsewhere. Nothing shown, and no error, when neither
 * resolves or the lookup fails, Jira first, and what a card reads:
 * app/(app)/code/_components/issue-cards.model.test.ts. The real route's empty
 * answer for a branch and chat that name no issue:
 * app/api/code/spaces/[spaceId]/chats/[chatId]/issues/route.test.ts.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { connectCodeHost, createChat, createCodeSpace, prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

interface Ids {
  spaceId: string;
  chatId: string;
  spaceName: string;
}

async function stage(page: Page, testInfo: TestInfo): Promise<Ids> {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const spaceName = `Issue cards space (${tag})`;
  const spaceId = await createCodeSpace(page.request, {
    provider: 'github',
    name: spaceName,
    repository: 'acme/site',
    branch: 'main',
  });
  const chatId = await createChat(page.request, {
    spaceId,
    title: `Fix the retry loop (${tag})`,
  });
  return { spaceId, chatId, spaceName };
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

test.describe('issue cards', () => {
  test.beforeEach(async ({ page, request, person: _person }) => {
    await prepareCodeHost(request);
    await connectCodeHost(page, 'github');
  });

  test('renders a Jira card and a GitHub issue card on a match', async ({ page }, testInfo) => {
    const ids = await stage(page, testInfo);
    await page.route(
      `**/api/code/spaces/${ids.spaceId}/chats/${ids.chatId}/issues`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jira: {
              key: 'PROJ-9',
              title: 'Retry loop spins forever',
              status: 'In Progress',
              url: 'https://acme.atlassian.net/browse/PROJ-9',
            },
            github: {
              number: 41,
              title: 'Retry loop bug',
              state: 'open',
              url: 'https://github.com/acme/site/issues/41',
            },
          }),
        });
      }
    );

    await page.goto(`/code/${ids.spaceId}`);
    await expect(page.getByRole('heading', { level: 1, name: ids.spaceName })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: /PROJ-9/ })).toBeVisible();
    // why: exact, since the space's default instructions say "work in progress"
    // too.
    await expect(main.getByText('In Progress', { exact: true })).toBeVisible();
    await expect(main.getByRole('link', { name: /#41.*open/ })).toBeVisible();
    await shot(page, testInfo, 'issue-cards-both.png');

    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(main.getByRole('link', { name: /PROJ-9/ })).toBeVisible();
    await shot(page, testInfo, 'issue-cards-mobile.png');
  });
});
