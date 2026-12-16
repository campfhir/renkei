/**
 * why: Bitbucket is the sandbox stub's (`acme/pipeline-demo-*`: branches, its
 * files by branch, and its OIDC issuer).
 *
 * why: the rules are elsewhere. Which file is open, the edit and what Commit
 * sends: existing-pipeline.model.test.ts. When the tab opens on the file:
 * pipeline-builder.model.test.ts. The assistant's file and what it refuses:
 * lib/ci/pipeline-assistant.test.ts. The report step and how a report finds its
 * space: lib/ci/report-step.test.ts and lib/ci/deployment-reports.test.ts.
 *
 * invariant: the model is organization-wide. It carries this run's tag and goes
 * again through the admin route at the end.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { SANDBOX_STUB_URL } from './constants';
import {
  assignEnvironments,
  connectBitbucket,
  createCodeSpace,
  pipelineTab,
  prepareCodeHost,
} from './support/code-host';
import { addStubModel, scripted } from './support/stub-model';
import { reviewShot } from './support/screens';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const COMMIT = '5c1d9e7af0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5';
const BY_HAND = [
  'image: node:20',
  '',
  'pipelines:',
  '  branches:',
  '    main:',
  '      - step:',
  '          name: Deploy',
  '          deployment: production',
  '          script:',
  '            - npm ci',
  '            - ./deploy.sh',
  '',
].join('\n');
const EDITED = BY_HAND.replace(
  '            - npm ci\n',
  '            - npm ci\n            - npm test\n'
);

function field(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null && name in body
    ? Reflect.get(body, name)
    : undefined;
}

/**
 * why: the page scrolls inside the app's frame, so the window grows to what it
 * holds for the shot and is put back.
 */
async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const size = page.viewportSize();
  if (size) {
    const height = await page.evaluate(() => {
      const frame = document.querySelector('main .overflow-y-auto');
      return frame ? frame.scrollHeight + (window.innerHeight - frame.clientHeight) : 0;
    });
    await page.setViewportSize({
      width: size.width,
      height: Math.min(Math.max(height, 900), 2600),
    });
  }
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      `${name}.png`
    ),
  });
  if (size) await page.setViewportSize(size);
}

test('a pipeline written elsewhere: the tab opens on its file, the assistant edits it, it reports what it deploys', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  // why: a dev server compiles each route the first time it is asked for one.
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const repo = `acme/pipeline-demo-existing-${tag}`;
  let modelId: string | null = null;

  await prepareCodeHost(request);
  await connectBitbucket(page);
  try {
    const spaceId = await createCodeSpace(page.request, {
      name: `Existing pipeline (${tag})`,
      repository: repo,
      branch: 'main',
    });
    await assignEnvironments(page.request, spaceId);
    modelId = await addStubModel(page.request, tag);
    const onModel = await page.request.patch(`/api/spaces/${spaceId}`, {
      data: { llmModelId: modelId },
    });
    expect(onModel.ok(), await onModel.text()).toBe(true);

    const written = await page.request.put(
      `/api/code/spaces/${spaceId}/pipelines/config-file?branch=main`,
      { data: { text: BY_HAND, message: 'Add the pipeline' } }
    );
    expect(written.ok(), await written.text()).toBe(true);

    await page.goto(pipelineTab(spaceId));
    const main = page.getByRole('main');
    const file = main.getByRole('region', { name: 'The pipeline on main' });
    await expect(file).toContainText('Not built in Renkei', { timeout: 30_000 });
    await expect(file.getByLabel('bitbucket-pipelines.yml as it is on main')).toContainText(
      '- ./deploy.sh',
      { timeout: 30_000 }
    );
    await expect(main.getByRole('region', { name: 'Found in this repository' })).toHaveCount(0);
    await expect(
      main.getByRole('button', { name: 'Open a pull request with the pipeline' })
    ).toHaveCount(0);
    await shot(page, testInfo, 'existing-pipeline-01-file');

    await file.getByRole('button', { name: 'Ask the assistant to change it' }).click();
    const panel = page.getByRole('dialog', { name: 'Pipeline assistant' });
    await expect(panel).toContainText('edits bitbucket-pipelines.yml as it is');
    await panel.getByLabel('Ask the assistant').fill(
      scripted('Run the tests before it deploys.', [
        { tools: [{ name: 'read_file', input: { path: 'README.md' } }] },
        {
          tools: [
            {
              name: 'propose_file',
              input: { summary: 'Runs npm test before the deploy.', text: EDITED },
            },
          ],
        },
        { text: 'The tests now run before the deploy step’s script deploys.' },
      ])
    );
    const asked = page.waitForRequest(
      (r) => r.url().includes('/pipeline-builder/assistant?branch=main') && r.method() === 'POST'
    );
    await panel.getByRole('button', { name: 'Ask' }).click();

    expect((await asked).postDataJSON().file).toEqual({
      name: 'bitbucket-pipelines.yml',
      text: BY_HAND,
    });
    const proposed = panel.getByRole('group', { name: 'Proposed file' });
    await expect(proposed).toContainText('Runs npm test before the deploy.', { timeout: 30_000 });
    await proposed.getByRole('button', { name: 'Put it in the editor' }).click();
    await panel.getByRole('button', { name: 'Collapse the Pipeline assistant' }).click();

    const editor = file.getByRole('form', { name: 'Edit the pipeline file' });
    await expect(editor.getByLabel('bitbucket-pipelines.yml')).toHaveValue(EDITED);
    await shot(page, testInfo, 'existing-pipeline-02-proposal-in-editor');
    const committed = page.waitForRequest(
      (r) => r.url().includes('/pipelines/config-file?branch=main') && r.method() === 'PUT'
    );
    await editor.getByRole('button', { name: 'Commit' }).click();
    expect((await committed).postDataJSON()).toEqual({
      text: EDITED,
      message: 'Update bitbucket-pipelines.yml',
    });
    await expect(file.getByRole('status')).toContainText(
      'Committed bitbucket-pipelines.yml to main.'
    );
    await expect(file.getByLabel('bitbucket-pipelines.yml as it is on main')).toContainText(
      '- npm test'
    );

    const report = main.getByRole('region', { name: 'Record deployments in Renkei' });
    const snippet = report.getByLabel('What records deployments of production');
    await expect(snippet).toContainText('deployment: production');
    await expect(snippet).toContainText('oidc: true');
    await expect(snippet).toContainText('/api/deployments/report');
    await expect(report.getByRole('button', { name: 'Copy' })).toBeVisible();
    await shot(page, testInfo, 'existing-pipeline-03-report-step');

    const repository: unknown = await (
      await request.get(`${SANDBOX_STUB_URL}/bitbucket/2.0/repositories/${repo}`)
    ).json();
    const token = String(
      field(
        await (
          await request.post(`${SANDBOX_STUB_URL}/e2e/bitbucket-step-token`, {
            data: { repositoryUuid: field(repository, 'uuid'), branchName: 'main' },
          })
        ).json(),
        'token'
      )
    );
    for (const status of ['started', 'succeeded']) {
      const response = await page.request.post('/api/deployments/report', {
        headers: { Authorization: `Bearer ${token}` },
        data: { environment: 'production', status, commit: COMMIT, branch: 'main', run: '7' },
      });
      expect(response.status(), await response.text()).toBe(200);
    }
    await page.reload();
    const production = main.getByRole('region', { name: 'production', exact: true });
    await expect(production).toContainText('Healthy', { timeout: 30_000 });
    await expect(production).toContainText('5c1d9e7');

    await expect(file).toContainText('Not built in Renkei');

    const build = main.getByRole('region', { name: 'Or build it from blocks' });
    await expect(build).toContainText('merging it replaces the file here');
    await build.getByRole('button', { name: 'Replace it with one built from blocks' }).click();
    await expect(main.getByRole('region', { name: 'Found in this repository' })).toBeVisible();
    await expect(main.getByText('already has a pipeline that was not built here')).toBeVisible();
    await shot(page, testInfo, 'existing-pipeline-04-builder');
    await main.getByRole('button', { name: 'See the file on the branch' }).click();
    await expect(file.getByLabel('bitbucket-pipelines.yml as it is on main')).toBeVisible();
  } finally {
    if (modelId) await page.request.delete(`/api/admin/llm-models/${modelId}`);
  }
});
