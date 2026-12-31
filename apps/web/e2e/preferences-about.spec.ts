/**
 * Preferences › Profile, About you end to end: the person writes what Renkei should
 * know about them, saves it, finds it there after a reload, and starts a
 * chat that helps them update it with the ask waiting in its box. On a
 * phone the box fits the screen.
 *
 * When Save is on, what it sends and what a refusal leaves are
 * about-form.model.test.ts's; how the document is kept and what the prompt
 * carries of it is lib/context/person.db.test.ts's.
 */

import { test, expect } from './fixtures';
import { hydrated } from './support/settle';

test('about you: what is written is saved, comes back, and a chat can help update it', async ({
  page,
  person: _person,
}) => {
  await page.goto('/preferences/profile');
  await hydrated(page);
  const main = page.getByRole('main');
  const box = main.getByRole('textbox', { name: 'About you' });
  const save = main.getByRole('button', { name: 'Save' });
  await expect(box).toHaveValue('');
  await expect(save).toBeDisabled();

  const markdown = '# Role\nI run finance operations.\n\n# Answers\nBrief, numbers first.';
  await box.fill(markdown);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/preferences/context') && response.request().method() === 'PUT'
  );
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(main.getByText('Saved.')).toBeVisible();

  await page.reload();
  await hydrated(page);
  await expect(box).toHaveValue(markdown);

  // On a phone the box stays inside the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await box.boundingBox();
  expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true);

  await main.getByRole('button', { name: 'Update with chat' }).click();
  await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(
    /^Help me update what Renkei knows about me/
  );
});
