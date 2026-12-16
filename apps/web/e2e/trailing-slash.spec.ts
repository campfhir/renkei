/**
 * why: Next's own trailing-slash redirect is off (next.config.ts) so that a
 * code-space preview's address keeps its slash, the root of somebody
 * else's site, where its relative links start. The request proxy takes it
 * off every other path instead. Which paths are which is
 * lib/trailing-slash.test.ts's; this file shows that the server does both.
 */

import { test, expect } from './fixtures';

test('a page’s trailing slash comes off, and a preview’s address keeps its own', async ({
  page,
  person,
}) => {
  expect(person.subject).toBeTruthy();

  await page.goto('/about/');
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('main')).toBeVisible();

  const api = await page.request.get('/api/health/?probe=1', { maxRedirects: 0 });
  expect(api.status()).toBe(308);
  expect(api.headers().location).toMatch(/\/api\/health\?probe=1$/);

  // why: a share link's address is not the app's to tidy, so there is no
  // redirect, and the answer is the relay's own (nobody holds this token).
  const token = 'e'.repeat(43);
  const shared = await page.request.get(`/api/code/preview/${token}/`, { maxRedirects: 0 });
  expect(shared.status()).not.toBe(308);
  expect(shared.status()).toBeGreaterThanOrEqual(400);

  // why: nor is the preview host's, which answers only for the host it is set to.
  const hosted = await page.request.get(`/api/code/preview-host/t/${token}/`, {
    maxRedirects: 0,
  });
  expect(hosted.status()).toBe(404);
});
