/**
 * Files a reply produced, opened beside the chat and changed by hand,
 * end to end in a browser: the Open under a deck's picture opens the
 * editor with every slide drawn; a title typed and left is saved by the
 * app itself, with no model call, and becomes a new version; a slide
 * moves; an earlier version is looked at and brought back; a comment
 * is pinned to a slide and handed to the chat's message box; a Word
 * file's blocks, a workbook's cells and a CSV file's take the same path; and at a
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
import { request as playwrightRequest, type Page, type TestInfo } from '@playwright/test';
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
        write('calls.csv', 'Week,Logged\nWeek 1,12\nWeek 2,9\n'),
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

    // Edit, under the file's picture, opens the editor on every slide.
    const open = (filename: string) =>
      page
        .getByTestId('artifact-inline')
        .filter({ hasText: filename })
        .getByTestId('artifact-edit')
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

    // Ctrl+Z takes the change back, adding no version; Ctrl+Shift+Z makes it again.
    const undone = page.waitForResponse((response) => response.url().endsWith('/undo'));
    await page.keyboard.press('Control+z');
    expect((await undone).status()).toBe(200);
    await expect(title).toHaveValue('Latest message');
    await expect(editor.getByTestId('document-editor-versions')).toContainText('Version 1');
    await expect(editor.getByTestId('document-editor-undo')).toBeDisabled();
    expect(await edited(page, () => page.keyboard.press('Control+Shift+z'))).toBe(2);
    await expect(title).toHaveValue('Basis: latest Webex message');
    await expect(editor.getByTestId('document-editor-redo')).toBeDisabled();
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
    // The thread floats over the deck beside its slide, and Escape puts it away.
    await expect(thread).toHaveCSS('position', 'fixed');
    await shot(page, testInfo, 'document-editor-desktop-comments.png');
    await page.keyboard.press('Escape');
    await expect(thread).toHaveCount(0);
    await editor.getByTestId('document-editor-ask').click();
    await expect(page.getByRole('textbox', { name: /Message/ })).toHaveValue(
      /update\.pptx[\s\S]*Slide 2: Name the team here/
    );
    await editor.getByRole('button', { name: 'Comments on slide 2' }).click();
    await thread.getByRole('button', { name: 'Resolve comment' }).click();
    await page.keyboard.press('Escape');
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
    // The words sit on the page as text; the grip beside a block opens what it can become.
    await editor.getByRole('button', { name: 'Change paragraph 2' }).click();
    const blockMenu = editor.getByRole('menu', { name: 'Change paragraph 2' });
    expect(
      await edited(page, () => blockMenu.getByRole('menuitemradio', { name: 'Quote' }).click())
    ).toBe(3);
    await expect(parts.nth(1)).toHaveAttribute('data-layout', 'quote');
    // Moved up, it is the first block, and still says what was typed.
    await editor.getByRole('button', { name: 'Change paragraph 2' }).click();
    expect(
      await edited(page, () => blockMenu.getByRole('menuitem', { name: 'Move up' }).click())
    ).toBe(4);
    await expect(editor.getByRole('textbox', { name: 'Paragraph, paragraph 1' })).toHaveValue(
      'Helpdesk confirmed it was a cached session.'
    );
    await expect(parts.nth(0)).toHaveAttribute('data-layout', 'quote');
    // Tab sets a list item a step further in.
    const item = editor.getByRole('textbox', { name: 'Paragraph, paragraph 5' });
    await item.focus();
    expect(await edited(page, () => page.keyboard.press('Tab'))).toBe(5);
    if (SCREENS) {
      await parts.nth(2).hover();
      await editor.getByRole('button', { name: 'Change paragraph 3' }).click();
      await shot(page, testInfo, 'document-editor-desktop-word-menu.png');
      await page.keyboard.press('Escape');
    }
    await shot(page, testInfo, 'document-editor-desktop-word.png');

    // A press, then a press with Shift, chooses the paragraphs between, which a copy takes.
    await parts.nth(1).getByRole('textbox').click();
    await parts
      .nth(3)
      .getByRole('textbox')
      .click({ modifiers: ['Shift'] });
    await expect(editor.locator('[data-part][data-chosen]')).toHaveCount(3);
    const clip = await page.evaluate(() => {
      const data = new DataTransfer();
      document.activeElement?.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
      );
      return { text: data.getData('text/plain'), html: data.getData('text/html') };
    });
    expect(clip.text.split('\n')).toHaveLength(3);
    expect(clip.html).toMatch(/^<(h\d|p|ul|ol|blockquote)>/);
    await shot(page, testInfo, 'document-editor-desktop-word-selection.png');
    await page.keyboard.press('Escape');
    await expect(editor.locator('[data-part][data-chosen]')).toHaveCount(0);
    await expect(editor).toBeVisible();

    // Lines pasted into a paragraph become paragraphs after it; Ctrl+Z takes them back.
    await edited(page, () =>
      page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text/plain', 'First pasted line\nSecond pasted line');
        document.activeElement?.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        );
      })
    );
    await expect(parts).toHaveCount(7);
    await expect(parts.nth(2).getByRole('textbox')).toHaveValue('First pasted line');
    const unpastedLines = page.waitForResponse((response) => response.url().endsWith('/undo'));
    await page.keyboard.press('Control+z');
    expect((await unpastedLines).status()).toBe(200);
    await expect(parts).toHaveCount(5);
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

    // A workbook is its sheets. The file the renderer wrote holds no chart, so the one a
    // script's workbook would carry is put into what the server read of this one:
    // one anchored to cells, one a kind that is not drawn and pinned to none.
    await page.route('**/outline', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.outline.parts[0].charts = [
        {
          title: 'Calls logged',
          kind: 'bar',
          type: 'Bar',
          at: { row: 2, column: 3, rows: 12, columns: 4 },
          categories: ['Week 1', 'Week 2'],
          series: [{ name: 'Logged', values: [12, 9] }],
        },
        { title: 'Spread', kind: null, type: 'Scatter', categories: [], series: [] },
      ];
      await route.fulfill({ response, json: body });
    });
    await open('calls.xlsx');
    const grid = editor.getByTestId('document-editor-grid');
    const charts = editor.getByTestId('document-editor-chart');
    await expect(charts).toHaveCount(2);
    await page.unroute('**/outline');
    await expect(charts.nth(0)).toContainText('Calls logged');
    await expect(charts.nth(0).locator('svg').first()).toBeVisible();
    await expect(charts.nth(1)).toHaveText('Spread · Scatter chart, kept in the file');
    // The chart sits on the sheet where the workbook anchors it: its corner on D2.
    const corner = await grid.getByRole('textbox', { name: 'D2', exact: true }).boundingBox();
    const drawn = await charts.nth(0).boundingBox();
    if (!corner || !drawn) throw new Error('The chart or the cell under it is missing.');
    expect(Math.abs(drawn.x - corner.x)).toBeLessThan(3);
    expect(Math.abs(drawn.y - corner.y)).toBeLessThan(3);
    if (SCREENS) await shot(page, testInfo, 'document-editor-desktop-excel-chart.png');
    // A cell shows what its formula comes to, and the formula with the caret in it.
    const total = grid.getByRole('textbox', { name: 'B4' });
    await expect(total).toHaveValue('21');
    await total.focus();
    await expect(total).toHaveValue('=SUM(B2:B3)');
    // A cell typed in and left is saved, and what reads it follows.
    const cell = grid.getByRole('textbox', { name: 'B2', exact: true });
    await expect(cell).toHaveValue('12');
    await cell.fill('15');
    expect(await edited(page, () => cell.blur())).toBe(2);
    await expect(total).toHaveValue('24');
    // The open tab pressed again edits its name where it stands.
    await editor.getByRole('tab', { name: 'Calls', exact: true }).click();
    const sheetName = editor.getByRole('textbox', { name: 'Sheet name' });
    await sheetName.fill('Calls logged');
    expect(await edited(page, () => sheetName.press('Enter'))).toBe(3);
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

    // A CSV file is the same grid with no sheets around it.
    await page.setViewportSize({ width: 1280, height: 720 });
    await open('calls.csv');
    await expect(editor.getByRole('tablist')).toHaveCount(0);
    const csvCell = grid.getByRole('textbox', { name: 'B3', exact: true });
    await expect(csvCell).toHaveValue('9');
    await csvCell.fill('11');
    expect(await edited(page, () => csvCell.blur())).toBe(2);
    await shot(page, testInfo, 'document-editor-desktop-csv.png');
    const csv = await page.request.get(
      (await editor.getByRole('link', { name: 'Download calls.csv' }).getAttribute('href')) ?? ''
    );
    expect(await csv.text()).toBe('Week,Logged\nWeek 1,12\nWeek 2,11\n');

    // A header is its whole row; pressed again it offers what can be done with the row.
    const rowTwo = grid.getByRole('button', { name: 'Row 2', exact: true });
    await rowTwo.click();
    await rowTwo.click();
    const gridMenu = editor.getByTestId('document-editor-grid-menu');
    await shot(page, testInfo, 'document-editor-desktop-grid-menu.png');
    expect(
      await edited(page, () => gridMenu.getByRole('menuitem', { name: 'Insert row above' }).click())
    ).toBe(3);
    await expect(grid.getByRole('textbox', { name: 'A3', exact: true })).toHaveValue('Week 1');

    // A press and a press with Shift choose a block, which a copy takes as cells.
    await grid.getByRole('textbox', { name: 'A1', exact: true }).click();
    await grid.getByRole('textbox', { name: 'B4', exact: true }).click({ modifiers: ['Shift'] });
    await expect(grid.locator('td[data-selected]')).toHaveCount(8);
    const copied = await page.evaluate(() => {
      const data = new DataTransfer();
      document.activeElement?.dispatchEvent(
        new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
      );
      return data.getData('text/plain');
    });
    expect(copied).toBe('Week\tLogged\n\t\nWeek 1\t12\nWeek 2\t11');
    await shot(page, testInfo, 'document-editor-desktop-grid-selection.png');

    // Cells pasted are written from the cell the caret is in, as one change, which Ctrl+Z takes back.
    await grid.getByRole('textbox', { name: 'A2', exact: true }).click();
    expect(
      await edited(page, () =>
        page.evaluate(() => {
          const data = new DataTransfer();
          data.setData('text/plain', 'Week 0\t7');
          document.activeElement?.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          );
        })
      )
    ).toBe(4);
    await expect(grid.getByRole('textbox', { name: 'B2', exact: true })).toHaveValue('7');
    const unpasted = page.waitForResponse((response) => response.url().endsWith('/undo'));
    await page.keyboard.press('Control+z');
    expect((await unpasted).status()).toBe(200);
    await expect(grid.getByRole('textbox', { name: 'B2', exact: true })).toHaveValue('');

    // A column's right edge drags it wider.
    const columnA = grid.getByRole('button', { name: 'Column A', exact: true });
    const before = (await columnA.boundingBox())?.width ?? 0;
    const edge = await grid.getByRole('separator', { name: 'Resize column A' }).boundingBox();
    if (!edge) throw new Error('no resize handle');
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 + 80, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await columnA.boundingBox())?.width ?? 0).toBe(before + 80);
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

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

    // The same editor opens from the Library, on the file as the chat left it.
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/chat/artifacts');
    await hydrated(page);
    const list = page.getByRole('region', { name: 'Artifacts' });
    await list.getByRole('button', { name: /calls\.csv/ }).click();
    const details = page.getByRole('complementary', { name: 'Selected artifact' });
    await expect(details.getByRole('button', { name: 'Open' })).toBeVisible();
    await details.getByRole('button', { name: 'Edit' }).click();
    await expect(editor.getByRole('textbox', { name: 'B4', exact: true })).toHaveValue('11');
    // With no chat to keep beside it, the editor is the whole page.
    expect((await editor.boundingBox())?.width).toBe(1280);
    await shot(page, testInfo, 'document-editor-library.png');
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    // Last, as the press sends the page to an address only a desktop app answers.
    // Open hands the file to the desktop app: the app is given an address
    // it can read the file from with no sign-in of its own, for a while.
    const linked = page.waitForResponse((response) => response.url().endsWith('/open-link'));
    await page
      .getByTestId('artifact-inline')
      .filter({ hasText: 'calls.xlsx' })
      .getByTestId('artifact-open')
      .filter({ visible: true })
      .click();
    const link: { path: string } = await (await linked).json();
    expect(link.path).toMatch(/^\/api\/open\/calls\.xlsx\?token=/);
    const app = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const fetched = await app.get(link.path);
      expect(fetched.status()).toBe(200);
      expect(fetched.headers()['content-type']).toContain('spreadsheetml');
      expect((await fetched.body()).subarray(0, 2).toString()).toBe('PK');
      expect((await app.get(`${link.path}x`)).status()).toBe(404);
    } finally {
      await app.dispose();
    }
  } finally {
    await removeModel(page.request, modelId);
  }
});
