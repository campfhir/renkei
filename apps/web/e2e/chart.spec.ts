/**
 * A chart the model showed (chat_show_chart), in a browser: it draws live
 * in the thread from the rows it was given, in the app's theme; a press
 * on a bar picks it, and "Ask about this" puts a question in the message
 * box, unsent; the same data is a table one press away; and it fits a
 * phone.
 *
 * Only that path is here. What a chart request must say is
 * packages/ui/src/chart-spec.test.ts; where bars and lines sit, and what
 * the table's sort and search do, are chart.model.test.ts and
 * table.model.test.ts; that a question from a preview is one plain line is
 * lib/mockups/chart.test.ts; where it goes in the box is
 * composer.model.test.ts.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted, type StubStep } from './support/stub-model';
import { createChat, readChat, send } from './support/chat';
import { hydrated, pointerReaches } from './support/settle';
import { reviewShot } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const SALES = {
  kind: 'bar',
  title: 'Sales by quarter',
  subtitle: 'Units sold',
  note: 'orders.csv, 1,204 rows',
  columns: ['Quarter', 'North', 'South'],
  rows: [
    ['Q1', 120, 80],
    ['Q2', 150, 95],
    ['Q3', 90, 130],
    ['Q4', 180, 110],
  ],
};

const CHANNELS = {
  kind: 'donut',
  title: 'Orders by channel',
  columns: ['Channel', 'Orders'],
  rows: [
    ['Web', 620],
    ['Store', 280],
    ['Phone', 100],
  ],
};

const TREND = {
  kind: 'line',
  title: 'Orders per month',
  columns: ['Month', 'Orders'],
  rows: [
    ['Jan', 31],
    ['Feb', 28],
    ['Mar', 44],
    ['Apr', 52],
    ['May', 49],
    ['Jun', 61],
  ],
};

/** The app's dark surface (app/globals.css, lib/mockups/document.ts). */
const DARK = 'rgb(10, 10, 10)';

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      name
    ),
    fullPage: true,
  });
}

const frame = (page: Page, title: string) =>
  page.frameLocator(`figure iframe[title="${title}"]:visible`);

test('a chart in a chat is live: a pressed bar offers a question, and the data is a table too', async ({
  page,
  person: _person,
}, testInfo) => {
  // A real turn is staged first, and the documents compile on first sight.
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const steps: StubStep[] = [
      {
        text: 'Here are the two views.',
        tools: [
          { name: 'chat_show_chart', input: SALES },
          { name: 'chat_show_chart', input: TREND },
          { name: 'chat_show_chart', input: CHANNELS },
        ],
      },
      { text: 'South overtook North in Q3.' },
    ];
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Sales ${tag}`,
    });
    await send(page.request, chatId, scripted('Chart the sales.', steps), modelId);

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);

    // --- It draws from its rows, with a legend for its two series. ---
    const sales = frame(page, 'Sales by quarter');
    await expect(sales.getByText('Units sold')).toBeVisible();
    await expect(sales.getByText('orders.csv, 1,204 rows')).toBeVisible();
    await expect(sales.getByRole('button', { name: 'North, Q1: 120' })).toBeVisible();
    await expect(sales.getByRole('button', { name: 'South, Q3: 130' })).toBeVisible();
    const south = sales.getByRole('button', { name: 'South', exact: true });
    await expect(south).toHaveAttribute('aria-pressed', 'true');
    // The other is a line, with no legend to draw for one series.
    const trend = frame(page, 'Orders per month');
    await expect(trend.getByRole('button', { name: 'Table', exact: true })).toBeVisible();
    await expect(trend.getByRole('button', { name: 'Orders', exact: true })).toHaveCount(0);
    // And a donut: a segment per part, the total in its middle.
    const channels = frame(page, 'Orders by channel');
    await expect(channels.getByRole('button', { name: 'Web: 620, 62%' })).toBeVisible();
    await expect(channels.getByText('1,000', { exact: true })).toBeVisible();
    await shot(page, testInfo, 'chart-01-light.png');
    // The bars stay in view from here on: nothing inside a frame that is
    // off screen can be pressed or waited on, since the browser stops
    // drawing it.
    await page.locator('figure iframe[title="Sales by quarter"]:visible').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'chart-01-light-bars.png');

    // --- Hiding a series from the legend takes its bars away. ---
    await south.click();
    await expect(south).toHaveAttribute('aria-pressed', 'false');
    await expect(sales.getByRole('button', { name: 'South, Q3: 130' })).toHaveCount(0);
    await south.click();

    // --- A pressed bar is picked, and offers the chat a question about it. ---
    const bar = sales.getByRole('button', { name: 'South, Q3: 130' });
    await pointerReaches(page, bar);
    await bar.click();
    await expect(sales.getByRole('status').filter({ hasText: 'Q3' })).toContainText('South: 130');
    const box = page.getByRole('main').getByRole('textbox', { name: 'Message' });
    await expect(box).toHaveValue('');
    // The button has just appeared inside the frame, and made the card
    // taller: it may be below the fold of a thread that is not following.
    // Bring it into view, then wait until a press reaches it.
    const ask = sales.getByRole('button', { name: 'Ask about this' });
    await ask.scrollIntoViewIfNeeded();
    await pointerReaches(page, ask);
    await ask.click();
    // In the box, for the person to send: nothing has gone.
    await expect(box).toHaveValue('In “Sales by quarter”, tell me more about South for Q3.');
    await expect(box).toBeFocused();
    await shot(page, testInfo, 'chart-02-asked.png');

    // --- The same data as a table, sorted by a press on a heading. ---
    await sales.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(sales.getByRole('columnheader', { name: 'South' })).toBeVisible();
    await sales.getByRole('button', { name: 'South' }).click();
    await sales.getByRole('button', { name: 'South' }).click();
    // Largest first: Q3's 130.
    await expect(sales.getByRole('row').nth(1)).toContainText('Q3');
    await sales.getByRole('button', { name: 'Chart', exact: true }).click();

    // --- Dark: the chart is on the app's dark surface. ---
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(sales.getByRole('button', { name: 'North, Q1: 120' })).toBeVisible();
    await expect
      .poll(() => sales.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor))
      .toBe(DARK);
    await shot(page, testInfo, 'chart-03-dark.png');

    // --- A phone: the chart is laid out at the card's width, nothing spills. ---
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sales.getByRole('button', { name: 'North, Q1: 120' })).toBeVisible();
    // A frame off screen is not redrawn until it is looked at (and nothing
    // inside it can be waited on meanwhile): bring the frame itself into
    // view, and the chart redraws at the card's new width a frame or two later.
    await page.locator('figure iframe[title="Sales by quarter"]:visible').scrollIntoViewIfNeeded();
    await expect
      .poll(() => sales.locator('html').evaluate((root) => root.scrollWidth - root.clientWidth))
      .toBeLessThanOrEqual(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'chart-04-phone.png');
  } finally {
    await removeModel(page.request, modelId);
  }
});

const ORDERS_CSV = [
  'Region,Channel,Amount',
  'North,Web,"1,200"',
  'South,Web,400',
  'North,Store,600',
  'South,Store,100',
  'North,Web,300',
  '',
].join('\n');

const PASTED = ['Month\tOrders', 'Jan\t31', 'Feb\t28', 'Mar\t44'].join('\n');

test('a chart is drawn from a CSV file of the chat, grouped on the server, and from a pasted table', async ({
  page,
  person: _person,
}, testInfo) => {
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Orders ${tag}`,
    });
    // The file, as the composer's attach button uploads it.
    const uploaded = await page.request.put(
      `/api/chat/attachments?chatId=${chatId}&filename=orders.csv&contentType=text/csv`,
      { data: Buffer.from(ORDERS_CSV), headers: { 'content-type': 'text/csv' } }
    );
    expect(uploaded.ok(), await uploaded.text()).toBe(true);

    const steps: StubStep[] = [
      {
        text: 'Charting both.',
        tools: [
          {
            name: 'chat_show_chart',
            input: {
              kind: 'bar',
              title: 'Amount by region',
              source: { filename: 'orders.csv' },
              shape: {
                group_by: ['Region'],
                measures: [{ column: 'Amount', how: 'sum', as: 'Amount' }],
              },
            },
          },
          {
            name: 'chat_show_chart',
            input: { kind: 'line', title: 'Orders pasted', source: { pasted: true } },
          },
        ],
      },
      { text: 'North leads.' },
    ];
    await send(
      page.request,
      chatId,
      scripted(`Chart orders.csv by region, and this too:\n\n${PASTED}\n`, steps),
      modelId
    );

    await page.goto(`/chat/${chatId}`);
    await hydrated(page);

    // --- From the file: five rows read, two drawn, the quoted thousands a number. ---
    const byRegion = frame(page, 'Amount by region');
    await expect(byRegion.getByRole('button', { name: 'Amount, North: 2,100' })).toBeVisible();
    await expect(byRegion.getByRole('button', { name: 'Amount, South: 500' })).toBeVisible();
    await expect(byRegion.getByText('orders.csv · 5 rows read')).toBeVisible();

    // --- From the paste: the table in the person's own message. ---
    const pasted = frame(page, 'Orders pasted');
    await expect(pasted.getByText('Pasted in the chat · 3 rows read')).toBeVisible();
    await pasted.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(pasted.getByRole('row').nth(3)).toContainText('Mar');
    await page.locator('figure iframe[title="Amount by region"]:visible').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'chart-05-from-file.png');

    // The model was told what was shown and its rows, and never sent them.
    const { messages } = await readChat(page.request, chatId);
    const thread = JSON.stringify(messages);
    expect(thread).toContain('2 row(s) from orders.csv');
    expect(thread).toContain('| North | 2100 |');
  } finally {
    await removeModel(page.request, modelId);
  }
});
