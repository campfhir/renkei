/**
 * why: the rules are elsewhere. Which links a check has is
 * pipeline-builder.model.test.ts's; the row added and where the cursor goes
 * are variables-editor.model.test.ts's; the check itself is packages/ci-blocks
 * pipeline.test.ts's.
 *
 * invariant: the block is organization-wide, so it carries this run's tag
 * and goes again through the admin route at the end.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import {
  assignEnvironments,
  connectBitbucket,
  createCodeSpace,
  pipelineTab,
  prepareCodeHost,
} from './support/code-host';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('pipeline builder: "Set it" opens the variable’s row ready for its value', async ({
  page,
  person: _person,
}, testInfo) => {
  // why: a dev server compiles each route the first time it is asked for one.
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  let blockId: string | null = null;

  await prepareCodeHost(page.request);
  await connectBitbucket(page);
  try {
    const made = await page.request.post('/api/admin/ci-blocks', {
      data: {
        key: `build-${tag}`,
        name: `Build ${tag}`,
        kind: 'build',
        description: null,
        definition: {
          kind: 'build',
          runsOn: { type: 'hosted', image: 'node:22' },
          inputs: [],
          variables: [{ name: 'DEPLOY_TOKEN', secured: true }],
          consumes: [],
          produces: [],
          caches: [],
          commands: 'npm ci && npm run build',
        },
      },
    });
    expect(made.status(), await made.text()).toBe(201);
    const madeBody: unknown = await made.json();
    blockId =
      typeof madeBody === 'object' && madeBody !== null && 'id' in madeBody
        ? String(madeBody.id)
        : null;
    expect(blockId).not.toBeNull();
    const published = await page.request.post(`/api/admin/ci-blocks/${blockId}/publish`);
    expect(published.ok(), await published.text()).toBe(true);

    const spaceId = await createCodeSpace(page.request, {
      name: `Set variable (${tag})`,
      repository: `acme/set-variable-${tag}`,
      branch: 'main',
    });
    const build = { block: `build-${tag}`, version: 1, inputs: {} };
    await assignEnvironments(page.request, spaceId);
    const staged = await page.request.put(
      `/api/code/spaces/${spaceId}/pipeline-builder?branch=main`,
      {
        data: {
          spec: {
            checks: [build],
            environments: [{ name: 'production', branch: 'main', steps: [build] }],
          },
        },
      }
    );
    expect(staged.ok(), await staged.text()).toBe(true);

    await page.goto(pipelineTab(spaceId));
    const main = page.getByRole('main');
    const checks = main.getByRole('region', { name: 'Before it runs' });
    await expect(checks).toContainText('DEPLOY_TOKEN is not set for pull requests, production.', {
      timeout: 30_000,
    });
    // why: where "Set" leads is read off the link itself. The page it opens
    // tidies its address back to what is picked as soon as its data is in, so
    // the variable asked for is in the address only for a moment.
    const setIt = checks.getByRole('link', { name: 'Set for production' });
    await expect(setIt).toHaveAttribute(
      'href',
      /tab=variables&set=DEPLOY_TOKEN&scope=environment&secret=1$/
    );
    await setIt.click();

    await expect(page).toHaveURL(/[?&]tab=variables$/);
    const production = main.getByTestId('variables-environment-production');
    const value = production.getByLabel('Value of DEPLOY_TOKEN');
    await expect(value).toBeFocused({ timeout: 30_000 });
    await expect(
      production.getByRole('button', { name: 'DEPLOY_TOKEN is a secret' })
    ).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.type('s3cret-value');
    await production.getByRole('button', { name: 'Save' }).click();
    await expect(production.getByRole('status')).toContainText('Saved: added DEPLOY_TOKEN.');
    // security: saved as a secret, its value is not on the page any more.
    await expect(value).toHaveValue('');
    await expect(value).toHaveAttribute('placeholder', 'Secret — type to replace');

    await page.goto(pipelineTab(spaceId));
    await expect(checks).toContainText('DEPLOY_TOKEN is not set for pull requests.', {
      timeout: 30_000,
    });
    await expect(checks.getByRole('link', { name: 'Set it' })).toHaveAttribute(
      'href',
      `/code/${spaceId}/environments?env=production&branch=main&tab=variables&set=DEPLOY_TOKEN&scope=repository&secret=1`
    );
  } finally {
    if (blockId) await page.request.delete(`/api/admin/ci-blocks/${blockId}`);
  }
});
