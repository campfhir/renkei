/**
 * why: the rules are elsewhere. The conversation, proposals and what each
 * button sends are pipeline-assistant.model.test.ts's; the space's blocks in
 * the rows, picker and file are pipeline-builder.model.test.ts's; the tool
 * loop and what it refuses are lib/ci/pipeline-assistant.test.ts's; space
 * blocks in the file are packages/ci-blocks pipeline.test.ts's.
 *
 * invariant: the block, the model and the drafted building block are
 * organization-wide, so they carry this run's tag and go again through the
 * admin routes at the end.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  connectBitbucket,
  createCodeSpace,
  prepareCodeHost,
  assignEnvironments,
  pipelineTab,
} from './support/code-host';
import { addStubModel, scripted } from './support/stub-model';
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

async function created(request: APIRequestContext, url: string, data: unknown): Promise<string> {
  const response = await request.post(url, { data });
  expect(response.status(), await response.text()).toBe(201);
  const body: unknown = await response.json();
  const id = typeof body === 'object' && body !== null && 'id' in body ? body.id : null;
  if (typeof id !== 'string') throw new Error(`no id from ${url}`);
  return id;
}

test('pipeline assistant: tailor a block to the source, apply it, make it reusable', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const testKey = `test-${tag}`;
  const ownKey = `build-billing-${tag}`;
  const reusableKey = `node-pnpm-build-${tag}`;
  const blockIds: string[] = [];
  let modelId: string | null = null;

  await prepareCodeHost(request);
  await connectBitbucket(page);
  try {
    const testId = await created(page.request, '/api/admin/ci-blocks', {
      key: testKey,
      name: `Test ${tag}`,
      description: null,
      kind: 'test',
      definition: {
        kind: 'test',
        runsOn: { type: 'hosted', image: 'node:22' },
        inputs: [],
        variables: [],
        consumes: [],
        produces: [],
        caches: [],
        commands: 'npm ci && npm test',
      },
    });
    blockIds.push(testId);
    const published = await page.request.post(`/api/admin/ci-blocks/${testId}/publish`);
    expect(published.ok(), await published.text()).toBe(true);

    const spaceId = await createCodeSpace(page.request, {
      name: `Assistant demo (${tag})`,
      repository: `acme/pipeline-assist-${tag}`,
      branch: 'main',
    });
    modelId = await addStubModel(page.request, tag);
    const onModel = await page.request.patch(`/api/spaces/${spaceId}`, {
      data: { llmModelId: modelId },
    });
    expect(onModel.ok(), await onModel.text()).toBe(true);
    const check = { block: testKey, version: 1, inputs: {} };
    await assignEnvironments(page.request, spaceId);
    const staged = await page.request.put(
      `/api/code/spaces/${spaceId}/pipeline-builder?branch=main`,
      { data: { spec: { checks: [check], environments: [] } } }
    );
    expect(staged.ok(), await staged.text()).toBe(true);

    await page.goto(pipelineTab(spaceId));
    const main = page.getByRole('main');

    const cta = page.getByRole('button', { name: 'Open the Pipeline assistant' });
    await expect(main.getByRole('region', { name: 'Found in this repository' })).toBeVisible({
      timeout: 30_000,
    });
    await cta.click();
    const panel = page.getByRole('dialog', { name: 'Pipeline assistant' });
    await expect(panel).toContainText('It reads this repository’s source');

    const ownBlock = {
      key: ownKey,
      name: `Build billing ${tag}`,
      description: 'pnpm, as the README says it builds.',
      version: 1,
      definition: {
        kind: 'build',
        runsOn: { type: 'hosted', image: 'node:20' },
        inputs: [],
        variables: [],
        consumes: [],
        produces: [{ name: 'dist', paths: ['dist'] }],
        caches: [],
        commands: 'pnpm install --frozen-lockfile\npnpm build',
      },
    };
    const question = scripted('Build it the way the repository does.', [
      {
        tools: [
          { name: 'list_files', input: { path: '' } },
          { name: 'read_file', input: { path: 'README.md' } },
        ],
      },
      {
        tools: [
          {
            name: 'propose_pipeline',
            input: {
              summary: 'Adds a pnpm build after the tests.',
              checks: [check, { block: ownKey, version: 1, inputs: {} }],
              // why: the proposal is this branch's pipeline alone, so it names the one
              // environment it deploys.
              environments: [{ name: 'production', branch: 'main', steps: [] }],
              blocks: [ownBlock],
            },
          },
        ],
      },
      { text: 'The README builds with pnpm, so I wrote a build block for it.' },
    ]);
    await panel.getByLabel('Ask the assistant').fill(question);
    const asked = page.waitForResponse(
      (r) =>
        r.url().includes('/pipeline-builder/assistant?branch=main') &&
        r.request().method() === 'POST'
    );
    await panel.getByRole('button', { name: 'Ask' }).click();
    const answer = await asked;
    // why: the question is taken as a job and worked out in the background;
    // the page follows it.
    expect(answer.status()).toBe(202);
    const { jobId } = await answer.json();
    expect(typeof jobId).toBe('string');

    expect(answer.request().postDataJSON().spec).toEqual({
      checks: [check],
      environments: [{ name: 'production', branch: 'main', steps: [] }],
    });

    // why: a dev server compiles the job's route the first time it is asked
    // for.
    await expect(panel).toContainText(
      'The README builds with pnpm, so I wrote a build block for it.',
      { timeout: 30_000 }
    );
    await panel.getByText('Read 2 paths').click();
    await expect(panel).toContainText('README.md');
    const proposal = panel.getByRole('group', { name: 'Proposed pipeline' });
    await expect(proposal).toContainText(`Pull requests: Test ${tag} → Build billing ${tag}`);
    await expect(proposal).toContainText(`Build billing ${tag} (new)`);

    await proposal.getByRole('button', { name: 'Apply to the builder' }).click();
    await expect(proposal.getByRole('button', { name: 'Applied to the builder' })).toBeDisabled();
    const pullRequests = main.getByRole('region', { name: 'On every pull request' });
    await expect(pullRequests).toContainText(`Build billing ${tag}`);
    await expect(pullRequests).toContainText('this space’s own');
    const own = main.getByRole('region', { name: 'This space’s own blocks' });
    await expect(own).toContainText('Used in Pull requests');
    await shot(page, testInfo, 'pipeline-assistant-00-applied');
    await main.getByRole('tab', { name: 'The file it writes' }).click();
    const file = main.getByRole('region', { name: 'The file it writes' });
    await expect(file).toContainText('pnpm install --frozen-lockfile');
    await expect(file).toContainText(`# block: ${ownKey}@v1, this space’s own`);
    await main.getByRole('tab', { name: 'Builder' }).click();

    // why: the window floats over the page, so it is collapsed to reach Save.
    await panel.getByRole('button', { name: 'Collapse the Pipeline assistant' }).click();
    await expect(panel).toBeHidden();

    const saved = page.waitForResponse(
      (r) => r.url().includes('/pipeline-builder?branch=main') && r.request().method() === 'PUT'
    );
    await main.getByRole('button', { name: 'Save without opening one' }).click();
    expect((await saved).request().postDataJSON().spec.blocks[0].key).toBe(ownKey);
    await expect(main.getByRole('status').filter({ hasText: 'Pipeline saved.' })).toBeVisible();
    await page.reload();
    await expect(main.getByRole('region', { name: 'This space’s own blocks' })).toContainText(
      `Build billing ${tag}`,
      { timeout: 30_000 }
    );

    // why: a reload leaves the dock collapsed and the conversation new.
    await page.getByRole('button', { name: 'Open the Pipeline assistant' }).click();
    const reuse = scripted(`Make Build billing ${tag} reusable for other spaces.`, [
      {
        tools: [
          {
            name: 'propose_building_block',
            input: {
              from: ownKey,
              key: reusableKey,
              name: `Node: build with pnpm ${tag}`,
              description: 'Installs with pnpm and runs a script.',
              definition: {
                ...ownBlock.definition,
                inputs: [{ name: 'script', type: 'text', default: 'build' }],
                commands: 'pnpm install --frozen-lockfile\npnpm ${input.script}',
              },
            },
          },
        ],
      },
      { text: 'Here is a general version; the build script is an input.' },
    ]);
    await panel.getByLabel('Ask the assistant').fill(reuse);
    await panel.getByRole('button', { name: 'Ask' }).click();
    const draft = panel.getByRole('group', { name: 'Proposed building block' });
    await expect(draft).toContainText(`Node: build with pnpm ${tag}`);
    await expect(draft).toContainText(`${reusableKey} · build · inputs: script`);
    const posted = page.waitForResponse(
      (r) => r.url().endsWith('/api/admin/ci-blocks') && r.request().method() === 'POST'
    );
    await draft.getByRole('button', { name: 'Save as a building block draft' }).click();
    const create = await posted;
    expect(create.status()).toBe(201);
    const draftId: unknown = (await create.json()).id;
    if (typeof draftId === 'string') blockIds.push(draftId);
    const review = draft.getByRole('link', { name: 'Review and publish it' });
    await expect(review).toHaveAttribute('href', `/admin/ci-blocks/${String(draftId)}`);

    await shot(page, testInfo, 'pipeline-assistant-01-building-block');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(() => {
      const frame = document.querySelector('main .overflow-y-auto');
      return Math.max(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
        frame ? frame.scrollWidth - frame.clientWidth : 0
      );
    });
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    for (const id of blockIds) await page.request.delete(`/api/admin/ci-blocks/${id}`);
    if (modelId) await page.request.delete(`/api/admin/llm-models/${modelId}`);
  }
});
