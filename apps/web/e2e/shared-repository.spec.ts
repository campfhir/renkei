/**
 * Two people with a code space each on one repository, end to end in two
 * browsers: what the second assigns nothing for is already there — the
 * environments the first set up — because environments, pipelines,
 * deployments and health belong to the repository; the page says another
 * space is on it; a change the second makes shows in the first's space;
 * and neither can open the other's space, which stays its owner's.
 *
 * Bitbucket is the sandbox stub's (`acme/pipeline-demo-*`: branches main
 * and develop). Where the rules went: whose a repository's records are,
 * and when the host is asked — lib/ci/repository.test.ts; what the two
 * spaces show — lib/ci/environments.test.ts; the note's words —
 * environments-page.model.test.ts; who a change notifies —
 * apps/worker/src/deployments/changes.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import {
  assignEnvironments,
  connectBitbucket,
  createCodeSpace,
  prepareCodeHost,
} from './support/code-host';
import { createPerson, signIn } from './support/person';

test('two code spaces on one repository share its environments, and stay their owners’', async ({
  page,
  request,
  browser,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const repository = `acme/pipeline-demo-shared-${tag}`;

  await prepareCodeHost(request);
  await connectBitbucket(page);
  const mine = await createCodeSpace(page.request, {
    name: `First on it (${tag})`,
    repository,
    branch: 'main',
  });
  await assignEnvironments(page.request, mine, [
    { name: 'production', production: true, branches: ['main'] },
    { name: 'dev', branches: ['develop'] },
  ]);

  const colleague = await createPerson(request, { displayName: `Second on it ${tag}` });
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await signIn(context, colleague);
    const theirPage = await context.newPage();
    await connectBitbucket(theirPage);
    const theirs = await createCodeSpace(theirPage.request, {
      name: `Second on it (${tag})`,
      repository,
      branch: 'main',
    });

    // The colleague set nothing up, and the first person's environments are there.
    await theirPage.goto(`/code/${theirs}?tab=environments`);
    const theirMain = theirPage.getByRole('main');
    await expect(
      theirMain.getByRole('navigation', { name: 'Environments' }).getByText('dev', { exact: true })
    ).toBeVisible({ timeout: 30_000 });
    await expect(theirMain.getByText(`One other code space is on ${repository}`)).toBeVisible();

    // The space itself is not shared: its owner's alone.
    expect((await theirPage.request.get(`/api/code/spaces/${mine}/environments`)).status()).toBe(
      404
    );
    expect((await page.request.get(`/api/code/spaces/${theirs}/environments`)).status()).toBe(404);

    // What the colleague changes is the repository's, so the first person sees it too.
    await assignEnvironments(theirPage.request, theirs, [
      { name: 'production', production: true, branches: ['main'] },
      { name: 'dev', branches: ['develop'] },
      { name: 'staging', branches: [] },
    ]);
    await page.goto(`/code/${mine}?tab=environments`);
    const main = page.getByRole('main');
    await expect(
      main.getByRole('navigation', { name: 'Environments' }).getByText('staging', { exact: true })
    ).toBeVisible({ timeout: 30_000 });
    await expect(main.getByText(`One other code space is on ${repository}`)).toBeVisible();
  } finally {
    await context.close();
  }
});
