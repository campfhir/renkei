/**
 * How the organization's sign-in is shown, in a browser: an administrator
 * types the button's words and sees them on the sign-in card drawn
 * beside the form, uploads a logo and sees it there, and someone signed
 * out can fetch that logo.
 *
 * Where the rules went:
 *   - the card's form (when Save is on, which files are sent, what the
 *     preview is drawn from) is
 *     app/(app)/admin/sign-in/branding.model.test.ts;
 *   - what a save keeps, which bytes are a logo and how one is served is
 *     app/api/admin/sign-in-branding/route.db.test.ts.
 *
 * The button's words are the whole organization's, and other specs read
 * the button by its words: this one answers the save at the browser's
 * edge and stores nothing. The light logo is its own; nothing else looks
 * at it, and it is removed at the end.
 */

import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const ROUTE = '/api/admin/sign-in-branding';
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect width="120" height="40" fill="#1d4ed8"/></svg>';

test.afterEach(async ({ page, person: _person }) => {
  await page.request.delete(`${ROUTE}/logo/light`);
});

test('an administrator words the organization’s button and gives it a logo', async ({
  page,
  browser,
  baseURL,
  person: _person,
}, testInfo) => {
  await page.route(`**${ROUTE}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const sent = route.request().postDataJSON();
    const now = await (await page.request.get(ROUTE)).json();
    await route.fulfill({ json: { ...now, buttonText: sent.buttonText } });
  });

  await page.goto('/admin/sign-in');
  await hydrated(page);
  const card = page.getByRole('main').getByRole('region', { name: 'Sign-in page' });
  const preview = card.getByRole('group', { name: 'Preview' });
  const save = card.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();

  // ── The words show on the card as they are typed, and Save sends them ──
  await card.getByLabel('Button text').fill('Sign in with SSO');
  await expect(preview.getByText('Sign in with SSO')).toBeVisible();
  const saved = page.waitForResponse(
    (response) => response.url().endsWith(ROUTE) && response.request().method() === 'PUT'
  );
  await save.click();
  expect((await saved).request().postDataJSON()).toEqual({ buttonText: 'Sign in with SSO' });
  await expect(save).toBeDisabled();

  // ── A logo is kept the moment it is picked, and drawn on the card ──
  const uploaded = page.waitForResponse(
    (response) => response.url().endsWith(`${ROUTE}/logo/light`) && response.ok()
  );
  await card
    .getByLabel('Light logo')
    .setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(LOGO) });
  const address: string = (await (await uploaded).json()).logos.light;
  const drawn = preview.getByTestId('sign-in-logo');
  await expect(drawn).toHaveAttribute('src', address);
  await expect
    .poll(() => drawn.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth > 0))
    .toBe(true);
  await expect(preview.getByText('Sign in with SSO')).toBeVisible();
  await reviewShot(card, { path: testInfo.outputPath('sign-in-branding.png') });

  // ── Someone signed out can fetch it, as a picture that can run nothing ──
  const visitor = await browser.newContext({ baseURL, reducedMotion: 'reduce' });
  try {
    const answer = await visitor.request.get(address);
    expect(answer.status()).toBe(200);
    expect(answer.headers()['content-type']).toBe('image/svg+xml');
    expect(answer.headers()['content-security-policy']).toContain('sandbox');
    expect(await answer.text()).toBe(LOGO);
  } finally {
    await visitor.close();
  }

  // ── A file that is no picture is refused where it is picked ──
  await card
    .getByLabel('Dark logo')
    .setInputFiles({ name: 'logo.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
  await expect(card.getByText('Use an SVG, PNG, JPEG or WebP.')).toBeVisible();

  // ── It fits a phone ──
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card.getByLabel('Button text')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // ── Removed, it is gone from the card ──
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('sign-in-logo-light').getByRole('button', { name: 'Remove' }).click();
  await expect(preview.getByTestId('sign-in-logo')).toHaveCount(0);
});
