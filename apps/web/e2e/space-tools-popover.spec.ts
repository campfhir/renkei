/**
 * why: a brand-new chat in a space (tool_config NULL) shows the space's
 * toolset checked only because the chat page hands the dialog that toolset.
 * That wiring, the footer staying in the viewport and the fit on a phone
 * are what only a browser shows. The rules are
 * tools-dialog.model.test.ts's: the chat ?? space ?? personal ?? built-in
 * chain the server follows (tool-config.ts's effectiveToolConfig), locked
 * connectors, what a toggle pins and what Save as my default sends.
 */

import path from 'node:path';
import { test, expect } from './fixtures';
import { openToolsDialog } from './support/tools-dialog';
import { reviewShot } from './support/screens';

const SCREENS = path.join(import.meta.dirname, '..', 'test-results', 'screens');

test('a new chat in a space starts from the space’s toolset, not the person’s personal default', async ({
  page,
  person: _person,
}, testInfo) => {
  // why: a personal default (batch jobs only) unlike both the space's toolset
  // (logs only) and the core set, so a chat showing the wrong tier is
  // unambiguous. Both stay in the picker; the built-ins do not.
  const personal = await page.request.put('/api/chat/tools', {
    data: { userDefault: { connectors: ['batch-jobs'] } },
  });
  expect(personal.ok(), await personal.text()).toBe(true);
  const created = await page.request.post('/api/spaces', {
    data: { name: 'Docs space', toolConfig: { connectors: ['logs'] } },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { spaceId } = await created.json();

  await page.goto(`/chat/new?space=${spaceId}`);
  await page.waitForURL(/\/chat\/[0-9a-f-]{36}$/);

  await openToolsDialog(page, () =>
    page.getByRole('button', { name: 'Tools', exact: true }).click()
  );
  const dialog = page.getByRole('dialog', { name: 'Tools' });
  await expect(page.getByRole('checkbox', { name: /Renkei logs/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Renkei batch jobs/ })).not.toBeChecked();
  // invariant: the built-ins are on in every chat, so the picker does not
  // list them.
  for (const builtIn of [
    /Renkei projects/,
    /Renkei bots/,
    /Renkei cards/,
    /Renkei memory/,
    /Renkei sandbox/,
    /^Knowledge/,
  ])
    await expect(dialog.getByRole('checkbox', { name: builtIn })).toHaveCount(0);

  await reviewShot(page, {
    path: path.join(SCREENS, testInfo.project.name, 'space-tools-popover-01-inherits-space.png'),
    fullPage: false,
  });

  const footer = dialog.getByTestId('tools-dialog-footer');
  await expect(footer.getByRole('button', { name: 'Save as my default' })).toBeInViewport();
  await expect(footer.getByRole('button', { name: 'Done' })).toBeInViewport();
  await expect(dialog.getByTestId('tools-dialog-list')).toHaveCSS('overflow-y', 'auto');
  await footer.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /Renkei logs/ })).toBeChecked();
  await expect(footer.getByRole('button', { name: 'Done' })).toBeInViewport();
  await reviewShot(page, {
    path: path.join(SCREENS, testInfo.project.name, 'project-tools-popover-02-mobile.png'),
    fullPage: false,
  });
});
