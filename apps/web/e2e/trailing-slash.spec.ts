/**
 * The trailing slash, on the real server. Next's own redirect for it is
 * off (next.config.ts) so that a code-space preview's address keeps its
 * slash — the root of somebody else's site, where its relative links
 * start — and the request proxy takes it off every other path instead.
 * Which paths are which is lib/trailing-slash.test.ts's; this file shows
 * that the server does both: a page and an API route of the app's own
 * still lose the slash, query kept, and a preview's address is answered
 * where it is.
 */

import { test, expect } from './fixtures';

test('a page’s trailing slash comes off, and a preview’s address keeps its own', async ({
  page,
  person,
}) => {
  expect(person.subject).toBeTruthy();

  // A page of the app's own: the browser ends up on the slashless address.
  await page.goto('/about/');
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('main')).toBeVisible();

  // An API route, as a client that follows nothing sees it.
  const api = await page.request.get('/api/health/?probe=1', { maxRedirects: 0 });
  expect(api.status()).toBe(308);
  expect(api.headers().location).toMatch(/\/api\/health\?probe=1$/);

  // A share link's address is not the app's to tidy: no redirect, and the
  // answer is the relay's own (nobody holds this token).
  const token = 'e'.repeat(43);
  const shared = await page.request.get(`/api/code/preview/${token}/`, { maxRedirects: 0 });
  expect(shared.status()).not.toBe(308);
  expect(shared.status()).toBeGreaterThanOrEqual(400);

  // Nor is the preview host's, which answers only for the host it is set to.
  const hosted = await page.request.get(`/api/code/preview-host/t/${token}/`, {
    maxRedirects: 0,
  });
  expect(hosted.status()).toBe(404);
});
