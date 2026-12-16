/**
 * why: one save goes end to end here, and the table at a phone's width. The
 * table's rules (what a search finds, the header's box, what is always on, what
 * a first tick starts from, Reset) are
 * preferences/default-tools-form.model.test.ts.
 */

import path from 'node:path';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');

test('preferences: a tool found by search is saved as a default for new chats', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto('/preferences/chats');
  await hydrated(page);
  const section = page.getByRole('region', { name: 'Default tools for new chats' });
  const table = section.getByRole('group', { name: 'Tools for new chats' });
  await expect(table.getByRole('columnheader', { name: 'Connector' })).toBeVisible();

  const off = table.locator('tbody tr').filter({ has: page.locator('input:not(:checked)') });
  const name = (await off.first().locator('label').innerText()).trim();
  const key = (await off.first().locator('input').getAttribute('id'))?.replace(
    'default-tool-chat-',
    ''
  );

  await section.getByRole('searchbox', { name: 'Search tools' }).fill('no such connector');
  await expect(table.getByText('No tool matches “no such connector”.')).toBeVisible();
  await section.getByRole('searchbox', { name: 'Search tools' }).fill(name);
  await expect(table.getByLabel(name, { exact: true })).toBeVisible();

  await table.getByLabel(name, { exact: true }).check();
  const [request] = await Promise.all([
    page.waitForRequest((sent) => sent.method() === 'PUT' && sent.url().endsWith('/tools')),
    section.getByRole('button', { name: 'Save default' }).click(),
  ]);
  expect(request.postDataJSON().kind).toBe('chat');
  expect(request.postDataJSON().userDefault.connectors).toContain(key);
  await expect(section.getByText('Saved.')).toBeVisible();

  await page.reload();
  await expect(table.getByLabel(name, { exact: true })).toBeChecked();
  await expect(section.getByRole('button', { name: 'Reset to the core set' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table.getByLabel(name, { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
  ).toBe(false);
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, 'default-tools-phone.png'),
    fullPage: true,
  });
});
