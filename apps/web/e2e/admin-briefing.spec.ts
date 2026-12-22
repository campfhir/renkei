/**
 * Admin › Briefings: an operator writes the organization's own words for
 * what one connector is read for, saves, finds them there after a reload,
 * and puts the built-in words back.
 *
 * What only a browser shows: the page renders for an operator, a save
 * reaches the route with only what changed, and the stored words come
 * back. The page's rules are admin/briefing/briefing-admin.model.test.ts;
 * the route's are app/api/admin/briefing/route.test.ts.
 *
 * The settings are the whole organization's, shared by every test on the
 * one server: this spec only rewrites one connector's words (which no
 * other spec reads) and leaves them as it found them. It never turns
 * briefings or a connector off.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { SCREENS, reviewShot } from './support/screens';
import { hydrated } from './support/settle';
import { addStubModel, removeModel } from './support/stub-model';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const WORDS = 'Pages changed in the spaces they follow, one line each.';

test('an operator picks the model briefings are written with', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    await page.goto('/admin/briefing');
    await hydrated(page);
    const main = page.getByRole('main');
    const picker = main.getByLabel('Model for briefings');
    await picker.selectOption(modelId);
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/briefing') && response.request().method() === 'PUT'
    );
    await main.getByRole('button', { name: 'Save' }).click();
    expect((await saved).request().postDataJSON()).toEqual({ modelId });
    await expect(main.getByText('Saved.')).toBeVisible();
    if (SCREENS) await main.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
    await reviewShot(page, { path: `test-results/admin-briefing-${testInfo.project.name}.png` });

    await page.reload();
    await expect(page.getByRole('main').getByLabel('Model for briefings')).toHaveValue(modelId);
  } finally {
    await page.request.put('/api/admin/briefing', { data: { modelId: null } });
    await removeModel(page.request, modelId);
  }
});

test('an operator rewrites what a connector is read for, and puts it back', async ({
  page,
  person: _person,
}) => {
  const savedTo = () =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/briefing') && response.request().method() === 'PUT'
    );
  try {
    await page.goto('/admin/briefing');
    await hydrated(page);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: 'Briefings' })).toBeVisible();
    await expect(main.getByLabel('People get a briefing on Home')).toBeChecked();

    const confluence = main.getByRole('region', { name: 'Confluence' });
    const words = confluence.getByLabel('What to look for');
    await expect(words).not.toHaveValue('');
    const save = main.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();

    await words.fill(WORDS);
    const saved = savedTo();
    await save.click();
    expect((await saved).request().postDataJSON()).toEqual({
      connectors: { 'atlassian-confluence': { lookFor: WORDS } },
    });
    await expect(main.getByText('Saved.')).toBeVisible();

    await page.reload();
    await hydrated(page);
    const again = page.getByRole('main').getByRole('region', { name: 'Confluence' });
    await expect(again.getByLabel('What to look for')).toHaveValue(WORDS);

    // Back to the built-in words: the organization's are taken away.
    await again.getByRole('button', { name: 'Put the built-in words back' }).click();
    const restored = savedTo();
    await page.getByRole('main').getByRole('button', { name: 'Save' }).click();
    expect((await restored).request().postDataJSON()).toEqual({
      connectors: { 'atlassian-confluence': { lookFor: null } },
    });
    await expect(again.getByText('Built-in')).toBeVisible();

    // It fits a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(again.getByLabel('What to look for')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await page.request.put('/api/admin/briefing', {
      data: { connectors: { 'atlassian-confluence': { lookFor: null } } },
    });
  }
});
