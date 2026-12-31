/**
 * Failures reach the log, and the Activity page opens for a person with no
 * Jira grant.
 *
 * Who sees which lines — a person without a grant sees their own activity
 * (lines tagged with their subject) rather than a refusal, and nobody
 * else's — is app/(app)/activity/log/actions.test.ts on Postgres, and what
 * /api/logs/client accepts is its route test. Kept here: a request that
 * fails in the browser is reported to /api/logs/client with the status and
 * the server's reason, end to end, and the page at phone width.
 */

import { test, expect } from './fixtures';

test('an upload the server refuses is reported to the log with its reason', async ({
  page,
  person: _person,
}) => {
  await page.goto('/chat/artifacts');
  // The file's parts go up; putting it together is what fails.
  await page.route('**/api/uploads/*/complete', (route) =>
    route.fulfill({ status: 500, json: { error: 'object store unavailable' } })
  );
  const reported = page.waitForRequest(
    (request) =>
      request.url().endsWith('/api/logs/client') &&
      request.method() === 'POST' &&
      (request.postData() ?? '').includes('"component":"fetch"')
  );

  await page
    .getByRole('main')
    .getByLabel('Upload artifacts')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello\n') });

  // The page says it failed, and says why.
  await expect(
    page
      .getByRole('main')
      .getByText(/notes\.txt: object store unavailable/)
      .filter({ visible: true })
  ).toBeVisible();

  const report = await reported;
  const body: unknown = report.postDataJSON();
  expect(body).toMatchObject({
    level: 'error',
    component: 'fetch',
    page: '/chat/artifacts',
    attrs: {
      method: 'POST',
      path: expect.stringMatching(/^\/api\/uploads\/[0-9a-f-]+\/complete$/),
      status: 500,
      detail: 'object store unavailable',
    },
  });
  expect((await report.response())?.status()).toBe(200);
});

test('at phone width the Activity page still opens for a person without Jira', async ({
  page,
  person: _person,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/activity/log');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Activity' })).toBeVisible();
  await expect(page.getByRole('main').getByText('Connect Jira to see your activity')).toHaveCount(
    0
  );
});
