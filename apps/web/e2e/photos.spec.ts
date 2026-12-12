/**
 * A photo for oneself and for a bot, end to end in a browser: the file is
 * picked, cropped and shrunk in the page, sent, and from then on drawn in
 * place of the letters wherever that face is shown.
 *
 *  1. Preferences › Profile: the person's own photo is chosen and saved,
 *     and the account button in the top bar shows it; removed, the
 *     initials are back. The page fits a phone.
 *  2. A bot's page: its owner presses the face, chooses a photo and
 *     saves, and the bot's face shows it there and in the list of bots.
 *
 * The rules are the models': when Save and Remove can be pressed and what
 * a file that is no picture leaves (photo-dialog.model.test.ts), what a
 * photo may be and the square taken from it (lib/photos/photo.test.ts).
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { hydrated } from './support/settle';

/** A one-pixel PNG: a real picture for the page to read, crop and shrink. */
const PICTURE = {
  name: 'face.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  ),
};

test('a person chooses their own photo, and the top bar shows it', async ({
  page,
  person: _person,
}) => {
  await page.goto('/preferences/profile');
  await hydrated(page);
  const main = page.getByRole('main');
  const account = page.getByRole('button', { name: 'Account menu' });
  await expect(account.locator('img')).toHaveCount(0);

  await main.getByRole('button', { name: 'Change your photo' }).click();
  const dialog = page.getByRole('dialog', { name: 'Your photo' });
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByLabel('Photo file').setInputFiles(PICTURE);
  await expect(dialog.getByRole('img', { name: 'The photo' })).toBeVisible();
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/account/photo') && response.request().method() === 'PUT'
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect((await saved).status()).toBe(200);
  await expect(dialog).toHaveCount(0);

  // The account button draws the photo, fetched from the people route.
  const shown = account.locator('img');
  await expect(shown).toHaveAttribute('src', /\/api\/people\/.+\/photo\?v=/);
  await expect.poll(() => shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);

  // At a phone's width nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Removed, the initials are back.
  await main.getByRole('button', { name: 'Change your photo' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(account.locator('img')).toHaveCount(0);
});

test('a bot’s owner gives it a photo, shown on its page and in the list', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Pictured ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentId = await createAgent(page.request, {
    name,
    instructions: '## Goal\n\nSay hello.',
  });
  await page.goto(`/agents/${agentId}`);
  await hydrated(page);
  const main = page.getByRole('main');
  const face = main.locator(`[data-bot-face="${agentId}"]`).first();
  await expect(face.locator('img')).toHaveCount(0);

  await main.getByRole('button', { name: 'Change its photo' }).click();
  const dialog = page.getByRole('dialog', { name: `A photo for ${name}` });
  await dialog.getByLabel('Photo file').setInputFiles(PICTURE);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/agents/${agentId}/photo`) &&
      response.request().method() === 'PUT'
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect((await saved).status()).toBe(200);
  await expect(dialog).toHaveCount(0);
  await expect(face.locator('img')).toHaveAttribute('src', /\/api\/agents\/.+\/photo\?v=/);

  await page.goto('/agents');
  await expect(
    page.getByRole('main').locator(`[data-bot-face="${agentId}"] img`).first()
  ).toBeVisible();
});
