/**
 * why: only that the app's own components really draw inside the sandboxed
 * frame, in the app's theme, is here. What each component draws is
 * packages/ui/src/components.test.tsx's; that the library is inlined, never
 * fetched, and which mockups follow the theme are
 * lib/mockups/document.test.ts's and request.test.ts's; everything else
 * about mockups is mockups.spec.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted, type StubStep } from './support/stub-model';
import { createChat, send } from './support/chat';
import { reviewShot } from './support/screens';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const REVENUE_SOURCE = `import { Badge, Button, Card } from '@renkei/ui';

export default function Revenue() {
  return (
    <div className="p-6">
      <Card title="Revenue" actions={<Badge tone="green">Up 12%</Badge>}>
        <p data-testid="figure" className="text-3xl font-semibold">1,250,000</p>
        <Button className="mt-4">Refresh</Button>
      </Card>
    </div>
  );
}
`;

const WHITE_PAGE_SOURCE =
  '<p data-testid="plain" class="p-6 text-gray-900">Drawn for a white page.</p>';

const WHITE = 'rgb(255, 255, 255)';
/** invariant: the app's dark surface (app/globals.css, lib/mockups/document.ts). */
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
  page.frameLocator(`figure iframe[title="Mockup: ${title}"]:visible`);

const pageColour = (page: Page, title: string) =>
  frame(page, title)
    .locator('body')
    .evaluate((body) => getComputedStyle(body).backgroundColor);

test('a mockup built from the app’s components follows the app’s theme; a plain one stays light', async ({
  page,
  person: _person,
}, testInfo) => {
  // why: a real turn is staged first, and the documents compile on first sight.
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const steps: StubStep[] = [
      {
        text: 'Here is the revenue card.',
        tools: [
          {
            name: 'chat_show_mockup',
            input: { title: 'Revenue card', format: 'react', source: REVENUE_SOURCE, width: 480 },
          },
          {
            name: 'chat_show_mockup',
            input: { title: 'Plain note', format: 'html', source: WHITE_PAGE_SOURCE, width: 480 },
          },
        ],
      },
      { text: 'Both are above.' },
    ];
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Revenue card ${tag}`,
    });
    await send(page.request, chatId, scripted('Show me a revenue card.', steps), modelId);

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`/chat/${chatId}`);
    const card = frame(page, 'Revenue card');
    await expect(card.getByRole('heading', { name: 'Revenue' })).toBeVisible();
    await expect(card.getByText('Up 12%')).toBeVisible();
    const button = card.getByRole('button', { name: 'Refresh' });
    await expect(button).toBeVisible();
    // why: a filled button shows the frame's own Tailwind found the library's classes.
    const fill = await button.evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(fill).not.toBe('rgba(0, 0, 0, 0)');
    expect(await pageColour(page, 'Revenue card')).toBe(WHITE);
    await shot(page, testInfo, 'mockup-ui-01-light.png');

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(card.getByRole('heading', { name: 'Revenue' })).toBeVisible();
    await expect.poll(() => pageColour(page, 'Revenue card')).toBe(DARK);
    await expect(frame(page, 'Plain note').getByTestId('plain')).toBeVisible();
    expect(await pageColour(page, 'Plain note')).toBe(WHITE);
    await shot(page, testInfo, 'mockup-ui-02-dark.png');
  } finally {
    await removeModel(page.request, modelId);
  }
});
