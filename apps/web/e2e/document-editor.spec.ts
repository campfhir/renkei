/**
 * Files a reply produced, opened beside the chat and changed by hand,
 * end to end in a browser: the Open under a deck's picture opens the
 * editor with every slide drawn; a title typed and left is saved by the
 * app itself, with no model call, and becomes a new version; a slide
 * moves; an earlier version is looked at and brought back; a comment
 * is pinned to a slide and handed to the chat's message box; a Word
 * file's paragraph and a workbook's cell take the same path; and at a
 * phone's width the editor is the whole screen and stays inside it.
 *
 * The files are real: the scripted stand-in model asks chat_write_file for
 * each, as artifact-inline.spec.ts does. What the editor decides — what a
 * press sends, what a refusal leaves on screen — is
 * document-editor.model.test.ts's; what an edit does to the file is
 * packages/document-edit's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted, type StubStep } from './support/stub-model';
import { createChat, send } from './support/chat';
import { SCREENS, reviewShot } from './support/screens';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });
// A review run's pictures are for a person to look at: sharp.
if (SCREENS) test.use({ deviceScaleFactor: 2 });

const DECK_MD = [
  '# Salesforce access and call logging',
  '',
  'Summary of recent weeks',
  '',
  '## Latest message',
  '',
  '- Can you try to log a call again?',
  '',
  '## Topic summaries',
  '',
  '- Login issues and caching',
  '- Screenshot sharing',
  '- Helpdesk coordination',
  '',
  '## Next steps',
  '',
  '- Confirm ownership',
].join('\n');

const MEMO_MD = [
  '# Access review',
  '',
  'Helpdesk confirmed the login issue was a cached session.',
  '',
  '## Next steps',
  '',
  '- Confirm ownership',
  '- Log a test call',
].join('\n');
const BOOK = JSON.stringify({
  sheets: [
    {
      name: 'Calls',
      rows: [
        ['Week', 'Logged'],
        ['Week 1', 12],
        ['Week 2', 9],
        ['Total', '=SUM(B2:B3)'],
      ],
    },
    { name: 'Notes', rows: [['Checked by helpdesk']] },
  ],
});

const write = (filename: string, content: string) => ({
  name: 'chat_write_file',
  input: { filename, content },
});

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
  });
}

/** Waits for the next edit to be answered, and returns the version it made. */
async function edited(page: Page, act: () => Promise<void>): Promise<number> {
  const answered = page.waitForResponse(
    (response) => response.url().endsWith('/edits') && response.request().method() === 'POST'
  );
  await act();
  const response = await answered;
  expect(response.status()).toBe(200);
  return (await response.json()).version;
}

test('a deck is opened beside the chat, changed by hand, and its versions kept @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'One project is enough for the editor.');
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const steps: StubStep[] = [
    {
      text: 'Writing it now.',
      tools: [
        write('update.pptx', DECK_MD),
        write('review.docx', MEMO_MD),
        write('calls.xlsx', BOOK),
      ],
    },
    { text: 'Here are the files.' },
  ];
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId, title: 'Webex update' });
    await send(page.request, chatId, scripted('make the deck', steps), modelId, {
      allow: true,
      timeout: 120_000,
    });
    await page.goto(`/chat/${chatId}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Webex update' })).toBeVisible();
    await hydrated(page);

    // Open, under the file's picture, opens the editor on every slide.
    const open = (filename: string) =>
      page
        .getByTestId('artifact-inline')
        .filter({ hasText: filename })
        .getByTestId('artifact-open')
        .click();
    await open('update.pptx');
    const editor = page.getByTestId('document-editor');
    await expect(editor).toBeVisible();
    const parts = editor.getByTestId('document-editor-part');
    await expect(parts).toHaveCount(4);
    await expect(editor.getByTestId('document-editor-versions')).toContainText('Version 1');
    // Each slide is drawn from the file: the first one's frame holds its title.
    await expect(
      parts.first().frameLocator('iframe').getByText('Salesforce access and call logging')
    ).toBeVisible();
    // The chat stays in reach beside it.
    await expect(page.getByRole('heading', { level: 1, name: 'Webex update' })).toBeVisible();
    await shot(page, testInfo, 'document-editor-desktop.png');

    // A title typed and left is saved, and the slide is drawn again with it.
    const title = editor.getByRole('textbox', { name: 'Title, slide 2' });
    await expect(title).toHaveValue('Latest message');
    await title.fill('Basis: latest Webex message');
    expect(await edited(page, () => title.blur())).toBe(2);
    await expect(editor.getByTestId('document-editor-versions')).toContainText('Version 2');
    await expect(
      parts.nth(1).frameLocator('iframe').getByText('Basis: latest Webex message')
    ).toBeVisible();

    // Notes that were not there are written.
    const notes = editor.getByRole('textbox', { name: 'Speaker notes, slide 2' });
    await notes.fill('Read the message aloud.');
    expect(await edited(page, () => notes.blur())).toBe(3);

    // A slide moves down, at once on screen and in the file.
    expect(
      await edited(page, () => editor.getByRole('button', { name: 'Move slide 2 down' }).click())
    ).toBe(4);
    await expect(editor.getByRole('textbox', { name: 'Title, slide 3' })).toHaveValue(
      'Basis: latest Webex message'
    );
    await shot(page, testInfo, 'document-editor-desktop-edited.png');

    // The versions say what each change was; an earlier one is looked at and brought back.
    await editor.getByTestId('document-editor-versions').click();
    const menu = editor.getByRole('menu', { name: 'Versions' });
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4);
    await expect(menu).toContainText('Moved slide 2 to 3');
    await expect(menu).toContainText('Edited the notes of slide 2');
    await expect(menu).toContainText('Original');
    await shot(page, testInfo, 'document-editor-desktop-versions.png');
    await menu.getByRole('menuitemradio', { name: /Version 1/ }).click();
    await expect(editor.getByRole('textbox', { name: 'Title, slide 2' })).toHaveValue(
      'Latest message'
    );
    await expect(editor.getByRole('button', { name: 'Move slide 2 down' })).toHaveCount(0);
    const restored = page.waitForResponse((response) => response.url().endsWith('/restore'));
    await editor.getByTestId('document-editor-restore').click();
    expect((await restored).status()).toBe(200);
    await expect(editor.getByTestId('document-editor-versions')).toContainText('Version 5');
    await expect(editor.getByRole('textbox', { name: 'Title, slide 2' })).toHaveValue(
      'Latest message'
    );

    // The download is the file as it now is: the deck's own bytes, changed.
    const file = await page.request.get(
      (await editor.getByRole('link', { name: 'Download update.pptx' }).getAttribute('href')) ?? ''
    );
    expect(file.status()).toBe(200);
    expect((await file.body()).subarray(0, 2).toString()).toBe('PK');

    // A comment is pinned to a slide, and the open ones are handed to the chat's message box.
    await editor.getByRole('button', { name: 'Comments on slide 2' }).click();
    const thread = editor.getByTestId('document-editor-thread');
    await thread.getByRole('textbox', { name: 'Comment on slide 2' }).fill('Name the team here');
    const commented = page.waitForResponse(
      (response) => response.url().endsWith('/comments') && response.request().method() === 'POST'
    );
    await thread.getByRole('button', { name: 'Comment', exact: true }).click();
    expect((await commented).status()).toBe(200);
    await expect(thread).toContainText('Name the team here');
    await shot(page, testInfo, 'document-editor-desktop-comments.png');
    await editor.getByTestId('document-editor-ask').click();
    await expect(page.getByRole('textbox', { name: /Message/ })).toHaveValue(
      /update\.pptx[\s\S]*Slide 2: Name the team here/
    );
    await thread.getByRole('button', { name: 'Resolve comment' }).click();
    await expect(editor.getByTestId('document-editor-ask')).toHaveCount(0);

    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

    // A Word file is its paragraphs: one rewritten is a new version of the file.
    await open('review.docx');
    await expect(parts).toHaveCount(5);
    const paragraph = editor.getByRole('textbox', { name: 'Paragraph, paragraph 2' });
    await expect(paragraph).toHaveValue('Helpdesk confirmed the login issue was a cached session.');
    await paragraph.fill('Helpdesk confirmed it was a cached session.');
    expect(await edited(page, () => paragraph.blur())).toBe(2);
    // Moved up, it is the first paragraph, and still says what was typed.
    expect(
      await edited(page, () => editor.getByRole('button', { name: 'Move paragraph 2 up' }).click())
    ).toBe(3);
    await expect(editor.getByRole('textbox', { name: 'Paragraph, paragraph 1' })).toHaveValue(
      'Helpdesk confirmed it was a cached session.'
    );
    await shot(page, testInfo, 'document-editor-desktop-word.png');
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

    // A workbook is its sheets: a cell typed in and left is saved, a formula shown as itself.
    await open('calls.xlsx');
    const grid = editor.getByTestId('document-editor-grid');
    await expect(grid.getByRole('textbox', { name: 'B4' })).toHaveValue('=SUM(B2:B3)');
    const cell = grid.getByRole('textbox', { name: 'B2', exact: true });
    await expect(cell).toHaveValue('12');
    await cell.fill('15');
    expect(await edited(page, () => cell.blur())).toBe(2);
    const sheetName = editor.getByRole('textbox', { name: 'Sheet name' });
    await sheetName.fill('Calls logged');
    expect(await edited(page, () => sheetName.blur())).toBe(3);
    await expect(editor.getByRole('tab', { name: 'Calls logged' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await editor.getByRole('tab', { name: 'Notes' }).click();
    await expect(grid.getByRole('textbox', { name: 'A1', exact: true })).toHaveValue(
      'Checked by helpdesk'
    );
    await editor.getByRole('tab', { name: 'Calls logged' }).click();
    await expect(cell).toHaveValue('15');
    // Closed, the picture in the thread is of the file as it now is.
    const preview = page.getByTestId('artifact-inline').filter({ hasText: 'calls.xlsx' });
    await shot(page, testInfo, 'document-editor-desktop-excel.png');
    if (SCREENS) {
      await page.setViewportSize(MOBILE_VIEWPORT);
      await shot(page, testInfo, 'document-editor-mobile-excel.png');
      await editor.getByRole('button', { name: 'Close' }).click();
      await open('review.docx');
      await expect(parts).toHaveCount(5);
      await shot(page, testInfo, 'document-editor-mobile-word.png');
    }
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);
    if (!SCREENS) await expect(preview).toContainText('Calls logged');

    // On a phone the editor is the whole screen, and nothing runs off it.
    await page.setViewportSize(MOBILE_VIEWPORT);
    await open('update.pptx');
    await expect(parts).toHaveCount(4);
    const box = await editor.boundingBox();
    expect(box?.x).toBe(0);
    expect(box?.width).toBe(MOBILE_VIEWPORT.width);
    for (const part of await parts.all()) {
      const bounds = await part.boundingBox();
      expect((bounds?.x ?? -1) >= 0).toBe(true);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
    }
    await expect(editor.getByRole('button', { name: 'Remove slide 1' })).toBeVisible();
    await shot(page, testInfo, 'document-editor-mobile.png');

    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);
  } finally {
    await removeModel(page.request, modelId);
  }
});
