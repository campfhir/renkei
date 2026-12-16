/**
 * why: the rules are tested elsewhere. The file box, the commit and run
 * requests and when they can be sent, how a run's state and duration read
 * are app/(app)/code/_components/pipelines-page.model.test.ts; the
 * variable rows, the lock and what Save sends are
 * variables-editor.model.test.ts; what the host is asked is
 * lib/code/host-variables.test.ts.
 *
 * invariant: Bitbucket is the stub in sandbox-stub.mjs (the app is pointed
 * at it with BITBUCKET_API_BASE_URL), which keeps one pipelines row per
 * repository. Each test's person makes a space on a repository of its own,
 * so no two tests share state.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { APIResponse, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  assignEnvironments,
  connectBitbucket,
  createChat,
  createCodeSpace,
  prepareCodeHost,
} from './support/code-host';
import { reviewShot } from './support/screens';

// why: the catalog's admin page is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const MOBILE_VIEWPORT = { width: 390, height: 844 };

interface Ids {
  tag: string;
  spaceId: string;
  name: string;
  repo: string;
}

/**
 * invariant: the repository must be one the stub's pipelines answer for
 * (`acme/pipelines-demo-*`).
 */
async function stage(page: Page, testInfo: TestInfo): Promise<Ids> {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const name = `Pipelines demo (${tag})`;
  const repo = `acme/pipelines-demo-${tag}`;
  const spaceId = await createCodeSpace(page.request, {
    name,
    description: 'Where the pipeline gets set up.',
    repository: repo,
    branch: 'main',
  });
  await assignEnvironments(page.request, spaceId);
  return { tag, spaceId, name, repo };
}

/**
 * why: the frame's own scroll container is checked as well as the
 * document. A wide table there would not show on the document, but
 * focusing a field beside it would drag the whole page's content off the
 * left edge.
 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const frame = document.querySelector('main .overflow-y-auto');
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      frame ? frame.scrollWidth - frame.clientWidth : 0
    );
  });
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Code space pipelines', () => {
  let ids: Ids;
  test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
    await prepareCodeHost(request);
    await connectBitbucket(page);
    ids = await stage(page, testInfo);
  });

  test('the space page link, a branch’s Runs tab, variables saved from the bulk edit box, a set-up repository drawn, phone width', async ({
    page,
  }, testInfo) => {
    // why: a dev server compiles each route the first time it is asked for one.
    test.setTimeout(180_000);
    const shot = (name: string) =>
      reviewShot(page, {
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
    const main = page.getByRole('main');
    const runsPath = `/code/${ids.spaceId}/environments?env=production&branch=main&tab=runs`;

    await page.goto(`/code/${ids.spaceId}`);
    await expect(page.getByRole('heading', { level: 1, name: ids.name })).toBeVisible({
      timeout: 30_000,
    });
    const strip = main.getByTestId('code-repo-strip');
    const link = strip.getByRole('link', { name: 'Pipelines', exact: true });
    await expect(link).toHaveAttribute('href', `/code/${ids.spaceId}/environments`);
    // why: the Repository tab is drawn once its Environment card is.
    await main.getByRole('tab', { name: 'Repository' }).click();
    await expect(main.getByRole('heading', { level: 2, name: 'Environment' }).first()).toBeVisible({
      timeout: 30_000,
    });
    for (const gone of ['Pipelines', 'Actions', 'Pipeline and deployments', 'Recent runs']) {
      await expect(main.getByRole('heading', { level: 2, name: gone, exact: true })).toHaveCount(0);
    }
    await expectNoHorizontalOverflow(page);
    await shot('code-pipelines-card.png');
    await main.getByRole('tab', { name: /^Chats/ }).click();

    await link.click();
    await expect(page).toHaveURL(new RegExp(`/code/${ids.spaceId}/environments`), {
      timeout: 30_000,
    });
    await main.getByRole('tab', { name: 'Runs' }).click();
    await expect(page).toHaveURL(/env=production&branch=main&tab=runs$/);
    await expect(main.getByRole('link', { name: 'Open on Bitbucket' })).toHaveAttribute(
      'href',
      `https://bitbucket.org/${ids.repo}/pipelines`,
      { timeout: 30_000 }
    );
    const runs = main.getByRole('region', { name: 'Recent runs' });
    const rows = runs.getByRole('row');
    // why: two is the branch's own runs, the ones on main and not the feature branch's.
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await expect(runs.getByRole('list')).toBeHidden();
    await expect(rows.nth(1)).toContainText('#1');
    await expect(rows.nth(1)).toContainText('Successful');
    await expect(rows.nth(1)).toContainText('main');
    await expect(runs).not.toContainText('feature/retry-invoices');
    const setup = main.getByRole('region', { name: 'Setup' });
    await expect(setup.getByText('Off', { exact: true })).toBeVisible();
    await expect(setup.getByText(/Not on main yet\./)).toBeVisible();
    await expect(setup.getByRole('button', { name: 'write one by hand' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot('code-pipelines-page.png');

    await main.getByRole('tab', { name: 'Variables' }).click();
    const repository = main.getByTestId('variables-repository');
    const production = main.getByTestId('variables-environment-production');
    await expect(repository.getByText('No variables.')).toBeVisible({ timeout: 30_000 });
    await expect(production.getByText('No variables.')).toBeVisible();
    await repository.getByRole('button', { name: 'Bulk edit' }).click();
    await repository
      .getByLabel('Repository variables as text')
      .fill(
        'BUILD_FLAVOR=npm_secret_value_123\nAPI_BASE_URL=https://api.example.test\nthis line is broken\n'
      );
    await repository.getByRole('button', { name: 'Apply to rows' }).click();
    await expect(repository.getByText(/Not read as variables: line 3/)).toBeVisible();
    await repository.getByRole('button', { name: 'BUILD_FLAVOR is a secret' }).click();
    await repository.getByRole('button', { name: 'Save' }).click();
    await expect(repository.getByRole('status')).toContainText(
      'Saved: added BUILD_FLAVOR, API_BASE_URL.'
    );
    await expect(repository.getByLabel('Value of BUILD_FLAVOR')).toHaveValue('');
    await expect(
      repository.getByRole('button', { name: 'BUILD_FLAVOR is a secret' })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(repository.getByLabel('Value of API_BASE_URL')).toHaveValue(
      'https://api.example.test'
    );
    expect(await page.content()).not.toContain('npm_secret_value_123');

    await repository.getByRole('button', { name: 'Bulk edit' }).click();
    const box = repository.getByLabel('Repository variables as text');
    await expect(box).toHaveValue('API_BASE_URL=https://api.example.test');
    await box.fill('  #  API_BASE_URL=https://api.example.test\nTIMEOUT=30\n');
    await shot('code-pipelines-bulk-edit.png');
    await repository.getByRole('button', { name: 'Apply to rows' }).click();
    await expect(repository.getByTestId('variable-API_BASE_URL')).toContainText('Will be removed');
    await shot('code-pipelines-bulk-applied.png');
    page.once('dialog', (dialog) => void dialog.accept());
    await repository.getByRole('button', { name: 'Save' }).click();
    await expect(repository.getByRole('status')).toContainText(
      'Saved: added TIMEOUT · removed API_BASE_URL.'
    );
    await expect(repository.getByLabel('Value of API_BASE_URL')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await shot('code-pipelines-variables.png');

    const api = `/api/code/spaces/${ids.spaceId}/pipelines`;
    const ok = async (response: Promise<APIResponse>) => {
      const answered = await response;
      expect(answered.ok(), await answered.text()).toBe(true);
      return answered;
    };
    await ok(page.request.put(api, { data: { enabled: true } }));
    await ok(
      page.request.put(`${api}/config-file?branch=main`, {
        data: {
          text: 'image: node:22\n\npipelines:\n  default:\n    - step:\n        script:\n          - npm test\n',
          message: 'Add bitbucket-pipelines.yml',
        },
      })
    );
    await ok(
      page.request.post(`${api}/runs`, {
        data: { ref: 'main', refType: 'branch', pattern: 'deploy' },
      })
    );
    await ok(
      page.request.put(`/api/code/spaces/${ids.spaceId}/variables`, {
        data: {
          scope: 'environment',
          environment: 'production',
          set: [{ key: 'DEPLOY_KEY', value: 'deploy-key-bytes', secured: true }],
          remove: [],
        },
      })
    );

    // why: read after a reload, because the stub is the truth, not the page.
    await page.reload();
    await expect(production.getByLabel('Value of DEPLOY_KEY')).toHaveValue('', {
      timeout: 30_000,
    });
    await expect(repository.getByLabel('Value of DEPLOY_KEY')).toHaveCount(0);
    expect(await page.content()).not.toContain('deploy-key-bytes');
    await main.getByRole('tab', { name: 'Runs' }).click();
    await expect(setup.getByText('On', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(setup.getByRole('button', { name: 'Turn off' })).toBeVisible();
    await expect(setup.getByText('On main.')).toBeVisible();
    await expect(setup.getByRole('button', { name: 'Edit file' })).toBeVisible();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText('#3');
    await expect(rows.nth(1)).toContainText('Pending');
    await expect(rows.nth(1)).toContainText('E2E Dev');
    await shot('code-pipelines-set.png');

    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto(runsPath);
    await expect(runs).toBeVisible({ timeout: 30_000 });
    await expect(runs.getByRole('table')).toBeHidden();
    const runCards = runs.getByRole('listitem');
    await expect(runCards).toHaveCount(2);
    await expect(runCards.nth(0)).toContainText('#3');
    await expect(runCards.nth(1)).toContainText('#1');

    await runs.getByRole('button', { name: 'Run pipeline' }).click();
    await expect(runs.getByRole('form', { name: 'Run pipeline' })).toBeVisible();
    await runs.getByRole('button', { name: 'Cancel' }).click();
    await expectNoHorizontalOverflow(page);
    await shot('code-pipelines-mobile.png');
  });

  test('a code chat’s overflow menu opens the space’s environments in a new tab', async ({
    page,
  }) => {
    // why: a dev server compiles each route the first time it is asked for one.
    test.setTimeout(180_000);
    const chatId = await createChat(page.request, { spaceId: ids.spaceId, title: 'Draft CI' });
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');
    await main.getByRole('button', { name: 'More', exact: true }).click();
    const opened = page.waitForEvent('popup');
    await page.getByRole('menuitem', { name: 'Pipelines', exact: true }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`/code/${ids.spaceId}/environments`));
    const there = tab.getByRole('main');
    await expect(there.getByRole('region', { name: 'production', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(there.getByRole('tab', { name: 'Variables' })).toBeVisible();

    await expect(page).toHaveURL(new RegExp(`/chat/${chatId}$`));
    await tab.close();
  });
});
