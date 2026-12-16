/**
 * why: only the one save end to end is here. The form's rules are
 * preferences/chat-archive-form.model.test.ts, the server's are
 * app/api/preferences/route.test.ts, and the sweep that archives chats runs in
 * the worker.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('preferences: archive old chats after a chosen number of days', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto(`/preferences/chats`);
  const section = page.getByRole('region', { name: 'Archive old chats' });
  await expect(section).toBeVisible();
  const days = section.getByLabel('Archive chats after (days)');
  await expect(days).toHaveValue('');
  await shot(page, testInfo, 'chat-archive-01-default');

  await days.fill('30');
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(section.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(section.getByLabel('Archive chats after (days)')).toHaveValue('30');
  await shot(page, testInfo, 'chat-archive-02-saved');

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.reload();
  await expect(section.getByLabel('Archive chats after (days)')).toBeVisible();
  await shot(page, testInfo, 'chat-archive-04-mobile');
});
