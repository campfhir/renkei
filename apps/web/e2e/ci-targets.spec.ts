/**
 * Targets, end to end in a browser: an operator connects a Bitbucket
 * workspace (an OAuth consumer's key and secret of the account's own, by
 * client credentials), adds a second workspace beside it with an account
 * and a webhook line of its own, and the GitHub organization (a
 * GitHub App's ID and private key, generated here), the runners each host
 * reports appear in no target, a target made by hand takes the runners
 * carrying its labels on both hosts, another is made from a loose runner's
 * labels in one click, a mistake in the labels is called out, and the page
 * fits a phone. On the way, the first workspace's pull request webhook: a
 * refused press saying why and a taken one reading Registered (its rules: workspace-webhook.model.test.ts; the calls to
 * Bitbucket: lib/ci/workspace-webhook.test.ts).
 *
 * The hosts are the sandbox stub's (e2e/sandbox-stub.mjs, `e2e-ci-*`): its
 * GitHub answers the App's installation and token exchange and the
 * organization's runners; its Bitbucket the client credentials grant for
 * the code hosts' test consumer (support/code-host.ts) and the runners
 * endpoint, which takes only the token that grant gave. Where the rules went: the cards, forms and suggestions —
 * targets-page.model.test.ts; matching runners to targets —
 * packages/ci-blocks targets.test.ts; reading each host, the JWT and the
 * refusals — lib/ci/runners.test.ts; secrets kept write-only —
 * lib/ci/targets.test.ts.
 *
 * The service accounts and targets are organization-wide: only this spec
 * writes the accounts, its targets carry this run's tag, and both go again
 * through the routes at the end. Runs in desktop-light only.
 */

import { generateKeyPairSync, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { prepareCodeHost } from './support/code-host';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const WORKSPACE = 'e2e-ci-acme';
const SECOND_WORKSPACE = 'e2e-ci-labs';

/** Forget both workspaces' accounts: organization-wide, and only this spec writes them. */
async function removeBitbucketAccounts(request: APIRequestContext) {
  for (const workspace of [WORKSPACE, SECOND_WORKSPACE]) {
    await request.delete(`/api/admin/ci-accounts/bitbucket?workspace=${workspace}`);
  }
}

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

/** This run's targets, and any a failed earlier run left with the same labels, go. */
async function removeTargets(
  request: APIRequestContext,
  keep: (name: string) => boolean = () => false
) {
  const page = await request.get('/api/admin/ci-targets');
  if (!page.ok()) return;
  const body: unknown = await page.json();
  const targets =
    typeof body === 'object' && body !== null && 'targets' in body && Array.isArray(body.targets)
      ? body.targets
      : [];
  for (const target of targets) {
    if (
      typeof target?.name === 'string' &&
      /^(workers|dmz)-/.test(target.name) &&
      !keep(target.name)
    ) {
      await request.delete(`/api/admin/ci-targets/${String(target.id)}`);
    }
  }
}

test('targets: connect both hosts, make targets from runners @smoke', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop-light',
    'The service accounts are organization-wide: one writer.'
  );
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  await removeTargets(page.request);
  // The Bitbucket connector is switched on: webhooks are taken only while it is.
  await prepareCodeHost(request);

  try {
    await page.goto('/admin');
    await page
      .getByRole('navigation', { name: 'Organization areas' })
      .getByRole('link', { name: 'Targets' })
      .click();
    await expect(page.getByRole('heading', { name: 'Targets', level: 1 })).toBeVisible();

    // --- Bitbucket, with an OAuth consumer of the account's own. ---
    await removeBitbucketAccounts(page.request);
    await page.reload();
    await hydrated(page);
    const accounts = page.getByTestId('account-bitbucket');
    await accounts.getByRole('button', { name: 'Connect Bitbucket' }).click();
    // The Bitbucket connector's consumer is not on offer: each account brings its own.
    await expect(
      accounts.getByRole('combobox', { name: 'Signs in with' }).getByRole('option')
    ).toHaveText([
      'An OAuth consumer’s key and secret',
      'A workspace access token',
      'A bot account’s API token',
    ]);
    await accounts.getByRole('textbox', { name: 'Workspace', exact: true }).fill(WORKSPACE);
    await accounts.getByRole('textbox', { name: 'Key', exact: true }).fill('e2e-bitbucket-client');
    await accounts.getByRole('textbox', { name: /^Secret/ }).fill('e2e-bitbucket-secret');
    await accounts.getByRole('button', { name: 'Save and read runners' }).click();
    await expect(page.getByRole('status')).toHaveText('Bitbucket account saved.');
    const bitbucket = page.locator(
      `[data-testid="account-bitbucket"][data-workspace="${WORKSPACE}"]`
    );
    await expect(bitbucket).toContainText('Connected');
    await expect(bitbucket).toContainText('2 runners · read just now');

    // --- Its pull request webhook: a line on the card, its registration in a
    // dialog. The stub registers nothing, so the real press comes back
    // refused, and says so. ---
    const webhook = bitbucket.getByTestId('workspace-webhook');
    const dialog = page.getByRole('dialog', { name: 'Pull request webhook' });
    await expect(bitbucket).toContainText('OAuth consumer e2e-bitbucket-client');
    await expect(webhook).toContainText('Not registered');
    await webhook.getByRole('button', { name: 'Register webhook' }).click();
    // The dialog shows where it delivers and what it asks for, in Bitbucket's words.
    await expect(dialog).toContainText('/api/webhooks/bitbucket');
    await expect(dialog).toContainText('No webhook to this address');
    const events = dialog.getByTestId('webhook-events');
    await expect(
      events.getByRole('row').filter({ hasText: 'repo:commit_status_updated' })
    ).toContainText('Whenever a build status is updated');
    await expect(
      events.getByRole('row').filter({ hasText: 'pullrequest:comment_updated' })
    ).toContainText('Received only');
    const refused = page.waitForResponse(
      (response) =>
        response
          .url()
          .endsWith(`/api/admin/ci-accounts/bitbucket/webhook?workspace=${WORKSPACE}`) &&
        response.request().method() === 'POST'
    );
    await dialog.getByRole('button', { name: 'Register webhook' }).click();
    expect((await refused).status()).toBe(409);
    await expect(dialog.getByRole('alert')).toContainText(`workspace ${WORKSPACE}`);
    await expect(webhook).toContainText('Not registered');

    // A registration Bitbucket takes, answered at the browser's edge.
    const itsWebhook = (url: URL) =>
      url.pathname === '/api/admin/ci-accounts/bitbucket/webhook' &&
      url.searchParams.get('workspace') === WORKSPACE;
    await page.route(itsWebhook, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            json: {
              webhook: {
                workspace: WORKSPACE,
                status: 'registered',
                url: 'https://renkei.example/api/webhooks/bitbucket',
                events: [{ key: 'repo:commit_status_updated', acted: true, description: '' }],
                hook: { active: true, events: ['repo:commit_status_updated'] },
              },
            },
          })
        : route.continue()
    );
    await dialog.getByRole('button', { name: 'Register webhook' }).click();
    await expect(dialog).toContainText('Switched on · 1 of 1 sent');
    await expect(dialog.getByRole('button', { name: 'Register webhook' })).toHaveCount(0);
    await shot(page, testInfo, 'ci-targets-webhook');
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(webhook.getByText('Registered', { exact: true })).toBeVisible();
    await expect(webhook.getByRole('button', { name: 'View registration' })).toBeVisible();
    await page.unroute(itsWebhook);

    // --- A second workspace beside it: its own account, runners and webhook line. ---
    await page.getByRole('button', { name: 'Add a workspace' }).click();
    const adding = accounts.filter({ hasText: 'Another Bitbucket workspace' });
    await adding.getByRole('textbox', { name: 'Workspace', exact: true }).fill(SECOND_WORKSPACE);
    await adding.getByRole('textbox', { name: 'Key', exact: true }).fill('e2e-bitbucket-client');
    await adding.getByRole('textbox', { name: /^Secret/ }).fill('e2e-bitbucket-secret');
    await adding.getByRole('button', { name: 'Save and read runners' }).click();
    await expect(page.getByRole('status')).toHaveText('Bitbucket account saved.');
    const second = page.locator(
      `[data-testid="account-bitbucket"][data-workspace="${SECOND_WORKSPACE}"]`
    );
    await expect(second).toContainText('1 runner · read just now');
    await expect(second.getByTestId('workspace-webhook')).toContainText('Not registered');
    await expect(bitbucket).toContainText('2 runners · read just now');
    await expect(page.getByRole('button', { name: 'Add a workspace' })).toBeVisible();

    // --- GitHub, with the App's ID and private key. ---
    const github = page.getByTestId('account-github');
    await github.getByRole('button', { name: /^(Connect GitHub|Change)$/ }).click();
    await github.getByRole('textbox', { name: 'Organization', exact: true }).fill(WORKSPACE);
    await github.getByRole('textbox', { name: 'App ID', exact: true }).fill('12345');
    await github.getByRole('textbox', { name: /^Private key/ }).fill(pem);
    await github.getByRole('button', { name: 'Save and read runners' }).click();
    await expect(page.getByRole('status')).toHaveText('GitHub account saved.');
    await expect(github).toContainText('2 runners · read just now');

    // --- Every runner is in no target yet. ---
    const loose = page.getByRole('region', { name: 'Runners in no target' });
    for (const name of ['workers-01', 'dmz-edge-01', 'labs-01', 'workers-02', 'build-mac-01']) {
      await expect(loose).toContainText(name);
    }

    // --- A target by hand, a label mistake called out first. ---
    await page.getByRole('button', { name: 'New target' }).click();
    const form = page.getByTestId('target-form');
    await form.getByRole('textbox', { name: /^Name/ }).fill(`workers-${tag}`);
    await form
      .getByRole('textbox', { name: /^GitHub runner labels/ })
      .fill('linux, onprem-workers');
    await expect(form.getByRole('alert')).toContainText(
      'GitHub labels must include self-hosted, or the job goes to a hosted runner.'
    );
    await expect(form.getByRole('button', { name: 'Save target' })).toBeDisabled();
    await form
      .getByRole('textbox', { name: /^GitHub runner labels/ })
      .fill('self-hosted, onprem-workers');
    await form
      .getByRole('textbox', { name: /^Bitbucket runner labels/ })
      .fill('self.hosted, onprem-workers');
    await form.getByRole('button', { name: 'Save target' }).click();
    await expect(page.getByRole('status')).toHaveText(`Target workers-${tag} saved.`);
    const workers = page.getByTestId('target-card').filter({ hasText: `workers-${tag}` });
    await expect(workers).toContainText('All 2 online');
    await expect(workers).toContainText('workers-01 online');
    await expect(workers).toContainText('workers-02 busy');
    await expect(loose).not.toContainText('workers-01');

    // --- Another, from a loose runner's labels. ---
    await loose
      .getByRole('listitem')
      .filter({ hasText: 'dmz-edge-01' })
      .getByRole('button', { name: 'Make a target from these labels' })
      .click();
    await expect(form.getByRole('textbox', { name: /^Bitbucket runner labels/ })).toHaveValue(
      'self.hosted, linux, dmz'
    );
    await form.getByRole('textbox', { name: /^Name/ }).fill(`dmz-${tag}`);
    await form.getByRole('button', { name: 'Save target' }).click();
    await expect(page.getByTestId('target-card').filter({ hasText: `dmz-${tag}` })).toContainText(
      '0 of 1 online'
    );
    await shot(page, testInfo, 'ci-targets-01-desktop');

    // --- At a phone's width: no sideways scroll. ---
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(workers).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'ci-targets-02-phone');
  } finally {
    await removeTargets(page.request);
    await removeBitbucketAccounts(page.request);
    await page.request.delete('/api/admin/ci-accounts/github');
  }
});
