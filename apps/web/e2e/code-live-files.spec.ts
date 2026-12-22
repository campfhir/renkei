/**
 * The code pane following its checkout in a browser: a file a chat writes
 * is in the tree while the reply is still being written, its row flashing
 * as added; the open file follows a change made elsewhere, the editor's
 * border flashing; a deleted file goes; and with "Flash changed files"
 * off in Preferences the tree still follows, without the flash.
 *
 * What flashes for what and for how long, and what is read again, are
 * app/(app)/code/_components/checkout-watch.model.test.ts; what the worker
 * says for what happens on the disk is
 * apps/worker-sandbox/src/files-watch.test.ts.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { startTurn } from './support/chat';
import { setUpCode, stageCodeSpace } from './support/code-host';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';
import { releaseStub, removeModel, scripted, toolStep } from './support/stub-model';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');

// The stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('the tree and the editor follow the checkout as it changes @smoke', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const hold = `live-files-${tag}`;
  const modelId = await setUpCode(page, request, tag);
  try {
    const { spaceId, chatIds } = await stageCodeSpace(page.request, {
      name: `Live files (${tag})`,
      repository: 'acme/billing-service',
      branch: 'main',
      chats: [`Live files chat (${tag})`],
      clone: true,
      llmModelId: modelId,
    });
    const chatId = chatIds[0]!;
    const files = `/api/code/spaces/${spaceId}/chats/${chatId}/files`;
    const auto = await page.request.patch(`/api/chat/chats/${chatId}`, {
      data: { autoMode: true },
    });
    expect(auto.ok()).toBe(true);

    const following = page.waitForResponse((response) => response.url().endsWith('/files/watch'));
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    expect((await following).status()).toBe(200);
    const tree = page.getByRole('main').getByRole('tree', { name: 'Files' });
    const row = (name: RegExp) => tree.locator('.flash-row', { hasText: name });
    await expect(row(/^README\.md/)).toBeVisible();

    // ── A file the chat writes shows before its reply is over ──
    await startTurn(
      page.request,
      chatId,
      scripted('Write the notes.', [
        toolStep('code_write_file', { path: 'live-notes.md', content: 'one' }),
        { text: 'Written.', until: hold },
      ]),
      modelId
    );
    await expect(row(/^live-notes\.md/)).toHaveAttribute('data-flash', 'added');
    await reviewShot(page, { path: path.join(RESULTS, 'code-live-files-added.png') });
    // Its flash ends by itself.
    await expect(row(/^live-notes\.md/)).not.toHaveAttribute('data-flash', /./);
    await releaseStub(request, hold);

    // ── The open file follows a change made elsewhere ──
    await row(/^live-notes\.md/)
      .getByRole('button', { name: /^live-notes\.md/ })
      .click();
    const editor = page.getByTestId('pane-editor');
    await expect(editor).toContainText('one');
    const put = await page.request.put(`${files}?path=live-notes.md`, {
      headers: { 'content-type': 'text/plain' },
      data: 'two',
    });
    expect(put.ok()).toBe(true);
    await expect(editor).toHaveAttribute('data-flash', 'changed');
    await expect(editor).toContainText('two');
    await reviewShot(page, { path: path.join(RESULTS, 'code-live-files-changed.png') });

    // ── A deleted file goes, once its flash is over ──
    const gone = await page.request.delete(`${files}?path=live-notes.md`);
    expect(gone.ok()).toBe(true);
    await expect(row(/^live-notes\.md/)).toHaveAttribute('data-flash', 'deleted');
    await expect(row(/^live-notes\.md/)).toHaveCount(0);

    // ── Flashing off: the tree follows all the same ──
    await page.goto('/preferences/code');
    await hydrated(page);
    const section = page.getByRole('region', { name: 'Code pane' });
    await section.getByRole('checkbox', { name: /Flash changed files/ }).uncheck();
    await section.getByRole('button', { name: 'Save' }).click();
    await expect(section.getByText('Saved.')).toBeVisible();
    const again = page.waitForResponse((response) => response.url().endsWith('/files/watch'));
    await page.goto(`/chat/${chatId}`);
    expect((await again).status()).toBe(200);
    await expect(row(/^README\.md/)).toBeVisible();
    const made = await page.request.post(files, { data: { path: 'quiet.md' } });
    expect(made.ok()).toBe(true);
    await expect(row(/^quiet\.md/)).toBeVisible();
    await expect(tree.locator('[data-flash]')).toHaveCount(0);
  } finally {
    await releaseStub(request, hold);
    await removeModel(page.request, modelId);
  }
});
