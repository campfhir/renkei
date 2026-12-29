/**
 * Reports end to end: a person rates a reply thumbs down with a comment
 * and reports a problem from the account menu, and an administrator reads
 * both on Organization › Reports and removes one. What a press does, what
 * a rating carries and who is told are the models' and routes' tests:
 * reply-rating.model.test.ts, report-problem.model.test.ts,
 * reports.model.test.ts, app/api/reports/route.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { addStubModel, removeModel } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { LLM_STUB_REPLY } from './constants';

// The person adds a model and reads the reports: an administrator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a rated reply and a reported problem reach the administrators, who read and remove them @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const why = `Wrong project ${tag}`;
  const problem = `Search is empty ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId, title: `Rated ${tag}` });
    await send(page.request, chatId, `What slipped? ${tag}`, modelId);

    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');
    await expect(main.getByText(LLM_STUB_REPLY).first()).toBeVisible();
    await hydrated(page);

    // Thumbs down saves at once and asks what was wrong.
    await main.getByText(LLM_STUB_REPLY).first().hover();
    const rated = page.waitForResponse(
      (response) =>
        response.url().includes('/api/reports/ratings') && response.request().method() === 'PUT'
    );
    await main.getByTestId('reply-thumb-down').first().click();
    expect((await rated).status()).toBe(200);
    await expect(main.getByTestId('reply-thumb-down').first()).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    const form = page.getByTestId('reply-rating-form');
    await form.getByRole('textbox', { name: 'Comment' }).fill(why);
    await form.getByRole('checkbox', { name: 'Include this reply and my question' }).check();
    const commented = page.waitForResponse(
      (response) =>
        response.url().includes('/api/reports/ratings') && response.request().method() === 'PUT'
    );
    await page.getByTestId('reply-rating-send').click();
    expect((await commented).status()).toBe(200);
    await expect(form).toHaveCount(0);

    // The rating is still there on a fresh load.
    await page.reload();
    await expect(main.getByTestId('reply-thumb-down').first()).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await hydrated(page);

    // A problem, from the account menu.
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByTestId('report-problem-open').click();
    const report = page.getByTestId('report-problem-form');
    await report.getByRole('textbox', { name: 'What went wrong?' }).fill(problem);
    await report.getByRole('checkbox', { name: /Include my recent activity/ }).check();
    const filed = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/reports') && response.request().method() === 'POST'
    );
    await page.getByTestId('report-problem-send').click();
    expect((await filed).status()).toBe(201);
    await expect(page.getByTestId('report-problem-sent')).toBeVisible();

    // The administrator's list: other tests' reports are on it too.
    await page.goto('/admin/reports');
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
    await hydrated(page);
    const rows = page.getByTestId('report-row');
    await expect(rows.filter({ hasText: problem })).toHaveCount(1);
    await expect(rows.filter({ hasText: why })).toContainText('Thumbs down');

    await rows.filter({ hasText: why }).click();
    const detail = page.getByTestId('report-detail');
    await expect(detail).toContainText(why);
    await expect(detail).toContainText(LLM_STUB_REPLY);
    await expect(detail).toContainText(`What slipped? ${tag}`);
    await expect(detail.getByRole('button', { name: 'Copy for a ticket' })).toBeVisible();

    const removed = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/reports') && response.request().method() === 'DELETE'
    );
    await detail.getByTestId('report-remove').click();
    expect((await removed).status()).toBe(200);
    await expect(rows.filter({ hasText: why })).toHaveCount(0);
    await expect(rows.filter({ hasText: problem })).toHaveCount(1);

    // A phone fits the list.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rows.filter({ hasText: problem })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);

    // Leave nothing organization-wide behind.
    await rows.filter({ hasText: problem }).click();
    await page.getByTestId('report-remove').click();
    await expect(rows.filter({ hasText: problem })).toHaveCount(0);
  } finally {
    await removeModel(page.request, modelId);
  }
});
