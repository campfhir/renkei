/**
 * A SharePoint file brought into a chat is a file of the chat's own that
 * remembers where it came from: it is edited here like any other, and
 * Save to SharePoint writes it back over the original. The path end to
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

    // The copy is a file under the reply, with the editor's Edit.
    await page
      .getByTestId('artifact-inline')
      .filter({ hasText: 'Rota.csv' })
      .getByTestId('artifact-edit')
      .filter({ visible: true })
      .click();
    const editor = page.getByTestId('document-editor');
    const cell = editor.getByRole('textbox', { name: 'B3', exact: true });
    await expect(cell).toHaveValue('Grace');
    const save = editor.getByTestId('document-editor-save-back');
    await expect(save).toHaveText('Save to SharePoint');

    // A change lands here first; the original has not moved.
    const edited = page.waitForResponse(
      (response) => response.url().endsWith('/edits') && response.request().method() === 'POST'
    );
    await cell.fill(tag);
    await cell.press('Enter');
    expect((await edited).status()).toBe(200);
    const original = () => request.get(ORIGINAL, { headers: { authorization: 'Bearer spec' } });
    expect(await (await original()).text()).not.toContain(tag);

    // Saved back, the original holds it, and the press says so.
    const saved = page.waitForResponse((response) => response.url().endsWith('/save-back'));
    await save.click();
    expect((await saved).status()).toBe(200);
    await expect(save).toHaveText('Saved to SharePoint');
    await expect(save).toBeDisabled();
    await reviewShot(page, { path: testInfo.outputPath('saved-back.png') });
    expect(await (await original()).text()).toBe(`Week,On call\nWeek 1,Ada\nWeek 2,${tag}\n`);

    // Someone else changes the original; a change made here is then not
    // written over theirs unasked.
    const theirs = `Week,On call\nWeek 1,Linus\nWeek 2,${tag}\n`;
    const written = await request.put(ORIGINAL, {
      headers: { authorization: 'Bearer spec', 'content-type': 'text/csv' },
      data: theirs,
    });
    expect(written.ok()).toBe(true);
    const mine = editor.getByRole('textbox', { name: 'B2', exact: true });
    const editedAgain = page.waitForResponse(
      (response) => response.url().endsWith('/edits') && response.request().method() === 'POST'
    );
    await mine.fill('Margaret');
    await mine.press('Enter');
    expect((await editedAgain).status()).toBe(200);
    const refused = page.waitForResponse((response) => response.url().endsWith('/save-back'));
    await save.click();
    expect((await refused).status()).toBe(409);
    const choice = editor.getByTestId('document-editor-conflict');
    await expect(choice).toContainText('Someone changed this file in SharePoint');
    expect(await (await original()).text()).toBe(theirs);
    await reviewShot(page, { path: testInfo.outputPath('changed.png') });

    // Taking theirs makes it the next version here; what was typed stays in the versions before.
    await choice.getByRole('button', { name: 'Take the SharePoint version' }).click();
    await expect(mine).toHaveValue('Linus');
    await expect(choice).toHaveCount(0);
    await expect(save).toHaveText('Saved to SharePoint');

    // Changed there again, and this time written over: a second, deliberate press.
    expect(
      (
        await request.put(ORIGINAL, {
          headers: { authorization: 'Bearer spec', 'content-type': 'text/csv' },
          data: 'Week,On call\n',
        })
      ).ok()
    ).toBe(true);
    const editedThird = page.waitForResponse(
      (response) => response.url().endsWith('/edits') && response.request().method() === 'POST'
    );
    await mine.fill('Margaret');
    await mine.press('Enter');
    expect((await editedThird).status()).toBe(200);
    await save.click();
    const over = page.waitForResponse(
      (response) => response.url().endsWith('/save-back') && response.status() === 200
    );
    await choice.getByRole('button', { name: 'Overwrite it' }).click();
    await over;
    await expect(save).toHaveText('Saved to SharePoint');
    expect(await (await original()).text()).toBe(`Week,On call\nWeek 1,Margaret\nWeek 2,${tag}\n`);
  } finally {
    // The stand-in keeps the file between runs: put it back as it started.
    await request.put(ORIGINAL, {
      headers: { authorization: 'Bearer spec', 'content-type': 'text/csv' },
      data: 'Week,On call\nWeek 1,Ada\nWeek 2,Grace\n',
    });
    await removeModel(page.request, modelId);
  }
});
