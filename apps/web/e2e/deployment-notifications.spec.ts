/**
 * why: Bitbucket is the sandbox stub's, and the application's check-ins are
 * plain requests with the environment's token, as its own code would send them.
 *
 * why: the rules are elsewhere. Which change falls under which setting and how
 * it reads: packages/ci-blocks/src/changes.test.ts. Who is told and which
 * agents wake: apps/worker/src/deployments/changes.test.ts. When a check-in or
 * a report is a change: lib/ci/deployment-changes.test.ts. The card's saving:
 * preferences-form.model.test.ts.
 *
 * invariant: the model is organization-wide. It carries this run's tag and goes
 * again through the admin route at the end.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  assignEnvironments,
  connectBitbucket,
  createCodeSpace,
  prepareCodeHost,
} from './support/code-host';
import { createAgent } from './support/agents';
import { createPerson, signIn } from './support/person';
import { addStubModel } from './support/stub-model';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      `${name}.png`
    ),
    fullPage: true,
  });
}

test('deployment notifications: the settings, a failing application in the feed, and the bot it wakes', async ({
  page,
  browser,
  request,
  person: _person,
}, testInfo) => {
  // why: a dev server compiles each route the first time it is asked for one.
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const spaceName = `Health alerts (${tag})`;
  let modelId: string | null = null;

  const other = await createPerson(request, { displayName: `No code host ${tag}` });
  const otherContext = await browser.newContext({ reducedMotion: 'reduce' });
  await signIn(otherContext, other);
  const otherPage = await otherContext.newPage();
  await otherPage.goto('/preferences/notifications');
  await expect(
    otherPage.getByRole('main').getByRole('heading', { name: 'Batch jobs' })
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    otherPage.getByRole('main').getByRole('region', { name: 'Deployments' })
  ).toHaveCount(0);
  await otherContext.close();

  const main = page.getByRole('main');
  await prepareCodeHost(request);
  await connectBitbucket(page);
  try {
    const spaceId = await createCodeSpace(page.request, {
      name: spaceName,
      repository: `acme/pipeline-demo-alerts-${tag}`,
      branch: 'main',
    });
    await assignEnvironments(page.request, spaceId);
    modelId = await addStubModel(page.request, tag);

    const agentId = await createAgent(page.request, {
      name: `Error responder ${tag}`,
      instructions: 'Say that the work is finished, then finish the run.',
      llmModelId: modelId,
      triggers: [
        {
          draft: {
            kind: 'event',
            eventId: 'deployments/health.changed',
            match: { states: ['error'] },
          },
          enabled: true,
        },
      ],
    });

    await page.goto(`/agents/${agentId}?tab=watches`);
    await hydrated(page);
    await page
      .getByRole('list', { name: 'What it can watch' })
      .getByRole('button', { name: /A deployed application’s health changes/ })
      .click();
    const watchDialog = page.getByRole('dialog');
    const filters = watchDialog.getByRole('group', { name: 'Only when the application is' });
    await expect(filters.getByLabel('Error')).toBeChecked({ timeout: 30_000 });
    await expect(filters.getByLabel('Healthy')).not.toBeChecked();
    await filters.getByLabel('Failed').check();
    await filters.getByLabel('Stopped').check();
    await expect(
      page.getByText('when the application is failed, stopped or reporting an error').first()
    ).toBeVisible();
    await filters.scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'deployment-notifications-00-trigger-filters');
    const agentSaved = page.waitForRequest(
      (r) => r.url().endsWith(`/api/agents/${agentId}`) && r.method() !== 'GET'
    );
    await watchDialog.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await agentSaved).postDataJSON().triggers[0].draft).toMatchObject({
      kind: 'event',
      eventId: 'deployments/health.changed',
      match: { states: ['failed', 'stopped', 'error'] },
    });
    // why: saving writes a fresh summary before it lands on the agent's page,
    // hence the long timeout.
    await expect(page).toHaveURL(new RegExp(`/agents/${agentId}(\\?.*)?$`), { timeout: 60_000 });

    await page.goto('/preferences/notifications');
    const card = main.getByRole('region', { name: 'Deployments' });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.getByLabel('A deployment fails — App')).toBeChecked();
    await expect(card.getByLabel('An application fails — App')).toBeChecked();
    await expect(card.getByLabel('An application stops — App')).toBeChecked();
    await expect(card.getByLabel('An application is unhealthy — App')).toBeChecked();
    await expect(card.getByLabel('A deployment succeeds — App')).not.toBeChecked();
    await expect(card.getByLabel('An application may be failing — App')).not.toBeChecked();
    await expect(card.getByLabel('An application is healthy again — App')).not.toBeChecked();

    await card.getByLabel('An application is healthy again — App').check();
    const saved = page.waitForRequest(
      (r) => r.url().endsWith('/api/preferences') && r.method() !== 'GET'
    );
    await card.getByRole('button', { name: 'Save' }).click();
    const sent = (await saved).postDataJSON().notifications;
    expect(sent.appRecovered).toEqual({ app: true, email: false, webex: false });
    expect(sent.deploymentFailed).toEqual({ app: true, email: false, webex: false });
    expect(Object.keys(sent)).not.toContain('batchFinished');
    await expect(card.getByText('Saved.')).toBeVisible();
    await reviewShot(card, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        'deployment-notifications-01-preferences.png'
      ),
    });

    const issued = await page.request.post(`/api/code/spaces/${spaceId}/health-token`, {
      data: { environment: 'production' },
    });
    expect(issued.ok(), await issued.text()).toBe(true);
    const { token } = await issued.json();
    const checkIn = async (body: unknown) => {
      const answered = await request.post('/api/health/check-in', {
        headers: { Authorization: `Bearer ${token}` },
        data: body,
      });
      expect(answered.status(), await answered.text()).toBe(200);
    };
    await checkIn({ status: 'healthy' });
    await checkIn({ status: 'error', message: 'database unreachable' });

    const errorRow = page
      .getByRole('link', { name: `production of “${spaceName}” reports an error` })
      .filter({ visible: true });
    await expect(async () => {
      await page.goto('/notifications');
      await expect(errorRow).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
    await expect(
      page.getByText(`production of “${spaceName}” is healthy`, { exact: false })
    ).toHaveCount(0);

    await checkIn({ status: 'healthy', message: 'recovered' });
    const recovered = page
      .getByRole('link', { name: `production of “${spaceName}” is healthy again` })
      .filter({ visible: true });
    await expect(async () => {
      await page.reload();
      await expect(recovered).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByRole('main').getByText('Deployments').first()).toBeVisible();
    await shot(page, testInfo, 'deployment-notifications-02-feed');

    await expect(async () => {
      await page.goto(`/agents/${agentId}`);
      await expect(page.getByText('Done', { exact: true }).first()).toBeVisible({
        timeout: 3_000,
      });
    }).toPass({ timeout: 60_000 });

    const tasks = page.getByRole('main').getByRole('region', { name: 'Tasks' });
    await expect(tasks.getByText(/^(Done|Up next|Working|Failed)$/)).toHaveCount(1);
    await shot(page, testInfo, 'deployment-notifications-03-agent-run');

    await page.goto('/notifications');
    await errorRow.click();
    await expect(page).toHaveURL(new RegExp(`/code/${spaceId}/environments\\?env=production`));
    await expect(
      page.getByRole('main').getByRole('region', { name: 'production', exact: true })
    ).toContainText('Healthy', { timeout: 30_000 });
  } finally {
    if (modelId) await page.request.delete(`/api/admin/llm-models/${modelId}`);
  }
});
