/**
 * A SharePoint file brought into a chat is a file of the chat's own that
 * lives in SharePoint: it opens as it is there, changes wait here until
 * Save writes them back, and its versions are SharePoint's. The path end to
 * end, against the suite's stand-in for Microsoft (sandbox-stub.mjs,
 * which holds Rota.csv and takes what is written over it); the rules of
 * the press are document-editor.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { SANDBOX_STUB_URL } from './constants';
import { addStubModel, removeModel, scripted } from './support/stub-model';
import { createChat, send } from './support/chat';
import { addConnectors, connectThrough, registerMicrosoft } from './support/connectors';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const ORIGINAL = `${SANDBOX_STUB_URL}/graph/v1.0/drives/drive-docs/items/file-rota/content`;

test('a SharePoint file is brought into a chat, changed, and saved back over the original', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'One project writes the one file.');
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    await registerMicrosoft(page.request);
    await addConnectors(page.request, ['microsoft']);
    await connectThrough(page, '/api/microsoft/authorize');

    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: 'Rota',
      toolConfig: { connectors: ['sharepoint'] },
    });
    await send(
      page.request,
      chatId,
      scripted('open the rota', [
        {
          text: 'Bringing it in.',
          tools: [
            {
              name: 'sharepoint_open_document',
              input: { driveId: 'drive-docs', itemId: 'file-rota' },
            },
          ],
        },
        { text: 'Here it is.' },
      ]),
      modelId,
      { allow: true, timeout: 120_000 }
    );
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);

    // The file under the reply opens in the editor, in step with SharePoint.
    const openEditor = () =>
      page
        .getByTestId('artifact-inline')
        .filter({ hasText: 'Rota.csv' })
        .getByTestId('artifact-edit')
        .filter({ visible: true })
        .click();
    await openEditor();
    const editor = page.getByTestId('document-editor');
    const b2 = editor.getByRole('textbox', { name: 'B2', exact: true });
    const b3 = editor.getByRole('textbox', { name: 'B3', exact: true });
    await expect(b3).toHaveValue('Grace');
    const save = editor.getByTestId('document-editor-save-back');
    const versions = editor.getByTestId('document-editor-versions');
    await expect(save).toHaveText('Saved to SharePoint');
    await expect(versions).toHaveText('Versions');

    const original = async () =>
      (await request.get(ORIGINAL, { headers: { authorization: 'Bearer spec' } })).text();
    /** Someone else saves the file in SharePoint. */
    const theyWrite = async (text: string) => {
      const written = await request.put(ORIGINAL, {
        headers: { authorization: 'Bearer spec', 'x-stub-author': 'Linus Torvalds' },
        data: text,
      });
      expect(written.ok()).toBe(true);
    };
    /** A cell typed here: it lands in the copy, not yet in SharePoint. */
    const type = async (cell: typeof b2, text: string) => {
      const edited = page.waitForResponse(
        (response) => response.url().endsWith('/edits') && response.request().method() === 'POST'
      );
      await cell.fill(text);
      await cell.press('Enter');
      expect((await edited).status()).toBe(200);
    };
    const rows = (week1: string, week2: string) =>
      `Week,On call\nWeek 1,${week1}\nWeek 2,${week2}\n`;

    // A change waits here until Save; then SharePoint has it as its next version.
    await type(b3, tag);
    await expect(versions).toHaveText('Not saved yet');
    expect(await original()).toBe(rows('Ada', 'Grace'));
    const saved = page.waitForResponse((response) => response.url().endsWith('/save-back'));
    await save.click();
    expect((await saved).status()).toBe(200);
    await expect(save).toHaveText('Saved to SharePoint');
    await expect(save).toBeDisabled();
    expect(await original()).toBe(rows('Ada', tag));
    await reviewShot(page, { path: testInfo.outputPath('saved-back.png') });

    // Changed in SharePoint with nothing unsaved here: opening it again shows theirs.
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);
    await theyWrite(rows('Linus', tag));
    await openEditor();
    await expect(b2).toHaveValue('Linus');

    // Changed there while a change waits here: Save asks, and nothing is written.
    await type(b2, 'Margaret');
    await theyWrite(rows('Dennis', tag));
    const refused = page.waitForResponse((response) => response.url().endsWith('/save-back'));
    await save.click();
    expect((await refused).status()).toBe(409);
    const choice = editor.getByTestId('document-editor-conflict');
    await expect(choice).toContainText('Someone changed this file in SharePoint');
    expect(await original()).toBe(rows('Dennis', tag));
    await reviewShot(page, { path: testInfo.outputPath('changed.png') });
    await choice.getByRole('button', { name: 'Take the SharePoint version' }).click();
    await expect(b2).toHaveValue('Dennis');
    await expect(choice).toHaveCount(0);
    await expect(save).toHaveText('Saved to SharePoint');

    // The same again, written over this time: a second, deliberate press.
    await type(b2, 'Margaret');
    await theyWrite('Week,On call\n');
    await save.click();
    const over = page.waitForResponse(
      (response) => response.url().endsWith('/save-back') && response.status() === 200
    );
    await choice.getByRole('button', { name: 'Overwrite it' }).click();
    await over;
    await expect(save).toHaveText('Saved to SharePoint');
    expect(await original()).toBe(rows('Margaret', tag));

    // Closing with a change waiting saves it on the way out.
    await type(b2, 'Barbara');
    const onClose = page.waitForResponse((response) => response.url().endsWith('/save-back'));
    await editor.getByRole('button', { name: 'Close' }).click();
    expect((await onClose).status()).toBe(200);
    await expect(editor).toHaveCount(0);
    expect(await original()).toBe(rows('Barbara', tag));

    // The versions are SharePoint's; an earlier one is brought back there, and shown here.
    await openEditor();
    await expect(b2).toHaveValue('Barbara');
    await versions.click();
    const listed = editor.getByRole('menu', { name: 'Versions in SharePoint' });
    await expect(listed.getByRole('menuitem').first()).toContainText('Current');
    await expect(listed.getByText('Linus Torvalds').first()).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('versions.png') });
    await listed.getByRole('menuitem', { name: /Version 1\.0/ }).click();
    await expect(b2).toHaveValue('Ada');
    await expect(b3).toHaveValue('Grace');
    expect(await original()).toBe(rows('Ada', 'Grace'));
    await editor.getByRole('button', { name: 'Close' }).click();
    await expect(editor).toHaveCount(0);

    // Archived, the chat's copy is dropped. Looked at again, it is fetched
    // from SharePoint: the picture is of the file as it is there now, which
    // the copy that was kept never held.
    const archived = await page.request.patch(`/api/chat/chats/${chatId}`, {
      data: { archived: true },
    });
    expect(archived.ok(), await archived.text()).toBe(true);
    await theyWrite(rows('Ada', `after-${tag}`));
    await page.goto(`/chat/${chatId}`);
    const picture = page
      .getByTestId('artifact-inline')
      .filter({ hasText: 'Rota.csv' })
      .filter({ visible: true });
    await expect(picture.getByText(`after-${tag}`)).toBeVisible();

    // The editor does the same when it is what finds the copy gone.
    await page.request.patch(`/api/chat/chats/${chatId}`, { data: { archived: false } });
    await page.request.patch(`/api/chat/chats/${chatId}`, { data: { archived: true } });
    const artifactId = (await picture.getByTestId('artifact-download').getAttribute('href'))
      ?.split('/')
      .pop();
    const outline = await page.request.get(`/api/chat/artifacts/${artifactId}/outline`);
    expect(outline.ok(), await outline.text()).toBe(true);

    // A copy that cannot be fetched again says so in the picture's place.
    await page.route('**/api/chat/attachments/*/preview*', (route) =>
      route.fulfill({ status: 404, json: { error: 'The file is unavailable.', code: 'store' } })
    );
    await page.reload();
    await expect(picture.getByTestId('artifact-inline-gone')).toHaveText('File not available');
    await reviewShot(page, { path: testInfo.outputPath('gone.png') });
  } finally {
    // The stand-in keeps the file between runs: put it back as it started.
    await request.put(ORIGINAL, {
      headers: {
        authorization: 'Bearer spec',
        'x-stub-reset': '1',
        'x-stub-author': 'Ada Lovelace',
      },
      data: 'Week,On call\nWeek 1,Ada\nWeek 2,Grace\n',
    });
    await removeModel(page.request, modelId);
  }
});
