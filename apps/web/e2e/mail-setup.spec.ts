/**
 * The organization's mail, set up in a browser: an administrator enters
 * the message service on Settings › General, the app makes itself a
 * signing key and publishes it, and a test message goes through the
 * service's stand-in, signed with a key the published key set vouches
 * for.
 *
 * Where the rules went: when Save and Send test may be pressed, what a
 * save sends and what a refused test shows are
 * app/(app)/admin/settings/mail-setup.model.test.ts; what a save keeps,
 * that the private half is sealed, a newer key and an older one removed
 * are app/api/admin/message-service/route.db.test.ts.
 *
 * The setup is the whole organization's, so this writes what every spec
 * writes (support/mail.ts) and leaves it on; only the sender, which no
 * other spec looks at, is this test's own.
 */

import { randomUUID } from 'node:crypto';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { test, expect } from './fixtures';
import { E2E_MAIL, mailSentTo } from './support/mail';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an administrator sets up mail and sends a test message @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const to = `mail-test-${tag}@example.test`;

  await page.goto('/admin/settings/general');
  await hydrated(page);
  const mail = page.getByRole('main').getByRole('region', { name: 'Mail' });
  const keySetUrl = (await mail.getByTestId('mail-key-set-url').textContent()) ?? '';
  expect(new URL(keySetUrl).pathname).toBe('/api/auth/jwks');

  // ── The service is entered and saved ──
  await mail.getByLabel('Service address').fill(`${E2E_MAIL.url}/`);
  await mail.getByLabel('Client ID').fill(E2E_MAIL.clientId);
  await mail.getByLabel('From').fill(`Renkei ${tag} <no-reply@example.test>`);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/message-service') && response.request().method() === 'PUT'
  );
  await mail.getByRole('button', { name: 'Save' }).click();
  const answer = await saved;
  expect(answer.status()).toBe(200);
  expect(answer.request().postDataJSON()).toEqual({
    ...E2E_MAIL,
    from: `Renkei ${tag} <no-reply@example.test>`,
  });
  await expect(mail.getByLabel('Service address')).toHaveValue(E2E_MAIL.url);
  await expect(mail.getByRole('button', { name: 'Save' })).toBeDisabled();

  // ── The app has a key of its own, and publishes its public half ──
  const keys = mail.getByRole('list', { name: 'Signing keys' });
  await expect(keys.getByText('Signs', { exact: true })).toHaveCount(1);
  await expect(keys.getByText(/^Expires /)).toHaveCount(1);
  const published = await (await page.request.get(new URL(keySetUrl).pathname)).json();
  expect(published.keys.length).toBeGreaterThan(0);
  expect(JSON.stringify(published), 'nothing private is published').not.toMatch(/"d":|"p":|"q":/);
  await reviewShot(page, { path: testInfo.outputPath('mail-setup.png') });

  // ── A test message goes through, signed with a published key ──
  await mail.getByRole('button', { name: 'Send test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send test' });
  await expect(dialog.getByLabel('To')).toHaveValue(/@/);
  await dialog.getByLabel('To').fill(to);
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Sent.');
  const sent = await mailSentTo(to);
  expect(sent.subject).toBe('A test message from Renkei');
  const { payload } = await jwtVerify(sent.assertion, createLocalJWKSet(published), {
    audience: `${E2E_MAIL.url}/api/auth/token`,
  });
  expect(payload.iss).toBe(E2E_MAIL.clientId);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  // ── On a phone the card still fits ──
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(mail.getByRole('button', { name: 'Send test' })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'the page does not scroll sideways'
  ).toBe(true);

  // Left as every spec writes it.
  const restored = await page.request.put('/api/admin/message-service', {
    data: { ...E2E_MAIL, from: '' },
  });
  expect(restored.ok()).toBe(true);
});
