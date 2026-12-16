/**
 * invariant: the test is the Renkei CLI (e2e/support/machine.ts). It makes
 * the space, connects a machine, is handed the model's file call when the
 * person sends a message from the page, and answers it.
 *
 * why: what a call does when the machine is slow, stopped or gone is
 * lib/code/local/machine.test.ts's.
 */

import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { createChat } from './support/chat';
import { connectCodeHost, prepareCodeHost } from './support/code-host';
import { connectMachine, type ConnectedMachine, type MachineCall } from './support/machine';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { reviewShot } from './support/screens';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'screens', 'local-code-space');

test.use({ roles: ['renkei-user', 'renkei-operator'] });

/**
 * invariant: the folder answers the code pane's tools as the CLI does
 * (apps/cli/internal/tools/pagegit.go). Every other call, a chat turn's,
 * waits in `turnCalls`.
 */
function serveFolder(machine: ConnectedMachine, repository: string, files: Record<string, string>) {
  let unpushed = 0;
  const committed: Record<string, string> = { ...files, 'README.md': '# hello\n' };
  const asked: MachineCall[] = [];
  const turnCalls: MachineCall[] = [];
  const waiting: ((call: MachineCall) => void)[] = [];
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const lines = (text: string) => text.split('\n').filter(Boolean).length;
  const changed = () =>
    Object.keys(files)
      .filter((path) => files[path] !== committed[path])
      .map((path) => ({
        path,
        added: lines(files[path]),
        deleted: committed[path] === undefined ? 0 : lines(committed[path]),
        status: committed[path] === undefined ? 'untracked' : 'modified',
      }));
  const answer = (call: MachineCall): unknown => {
    const input = call.input;
    switch (call.tool) {
      case 'fs_tree': {
        const folder = String(input.path ?? '');
        const prefix = folder ? `${folder}/` : '';
        const names = new Map<string, 'file' | 'dir'>();
        for (const path of Object.keys(files)) {
          if (!path.startsWith(prefix)) continue;
          const [first, ...rest] = path.slice(prefix.length).split('/');
          names.set(prefix + first, rest.length ? 'dir' : 'file');
        }
        return {
          path: folder,
          entries: [...names].map(([path, kind]) => ({
            path,
            kind,
            sizeBytes: kind === 'file' ? files[path].length : null,
            ignored: false,
          })),
        };
      }
      case 'fs_read':
        return {
          content: files[String(input.path)],
          sha256: sha(files[String(input.path)]),
          size: 1,
        };
      case 'fs_write':
        files[String(input.path)] = String(input.content);
        return { sha256: sha(String(input.content)), size: String(input.content).length };
      case 'git_diff':
        return { repo: true, branch: 'main', diff: '', files: changed(), truncated: false };
      case 'git_state':
        return {
          repo: true,
          branch: 'main',
          upstream: 'origin/main',
          ahead: unpushed,
          behind: 0,
          // security: the token in it stays on the machine: the page is shown the repository.
          origin: `https://ada:ghp_machine_only@github.com/${repository}.git`,
          head: 'c0ffee0123456789',
          files: changed(),
        };
      case 'git_commit':
        Object.assign(committed, files);
        unpushed += 1;
        return { branch: 'main', sha: 'c0ffee0123456789', subject: String(input.message) };
      case 'git_push':
        unpushed = 0;
        return { branch: 'main', remoteBranch: 'main', forced: false, output: '' };
    }
    return undefined;
  };
  void (async () => {
    for (;;) {
      const call = await machine.nextCall();
      const shaped = answer(call);
      if (shaped === undefined) {
        const next = waiting.shift();
        if (next) next(call);
        else turnCalls.push(call);
        continue;
      }
      asked.push(call);
      await machine.answer(call, JSON.stringify(shaped));
    }
  })();
  return {
    asked,
    nextTurnCall: (): Promise<MachineCall> => {
      const ready = turnCalls.shift();
      return ready ? Promise.resolve(ready) : new Promise((resolve) => waiting.push(resolve));
    },
  };
}

test('a chat in a local code space works in the files of the connected machine', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const name = `Local ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  const made = await page.request.post('/api/code/local/spaces', { data: { name } });
  expect(made.status(), await made.text()).toBe(201);
  const { spaceId } = await made.json();
  const chatId = await createChat(page.request, { llmModelId: modelId, spaceId });
  const main = page.getByRole('main');

  const repository = `acme/local-origin-${tag}`;
  await prepareCodeHost(request);
  await connectCodeHost(page, 'github');

  try {
    await page.goto('/code');
    await expect(main.getByRole('row').filter({ hasText: name })).toContainText('On your machine');

    await page.goto(`/code/${spaceId}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('No machine connected');
    await expect(main.getByRole('button', { name: 'New chat' })).toBeVisible();

    const machine = await connectMachine(page, spaceId, {
      label: `laptop-${tag}`,
      root: '/home/ada/site',
    });
    await page.reload();
    await expect(main.getByTestId('code-local-machine')).toContainText(`Connected: laptop-${tag}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('/home/ada/site');

    const code = await main.getByTestId('chat-resume-code').first().innerText();
    expect(chatId.startsWith(code)).toBe(true);
    const resumed = await page.request.get(`/api/code/local/spaces/${spaceId}/chats/${code}`);
    expect(await resumed.json()).toMatchObject({ chatId, code });
    const unknown = await page.request.get(`/api/code/local/spaces/${spaceId}/chats/00000000`);
    expect(unknown.status()).toBe(404);
    await reviewShot(page, { path: `${SHOTS}/1-space.png`, caret: 'initial' });
    await hydrated(page);
    await main.getByTestId('space-code-chats').getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/chat/${chatId}`));

    const folder = serveFolder(machine, repository, {
      'README.md': `# hello ${tag}\n`,
      'src/index.ts': 'export const answer = 42;\n',
    });
    await expect(main.getByTestId('pane-machine')).toContainText(`laptop-${tag}`);
    await expect(main.getByTestId('chat-resume-command')).toContainText(`renkei resume ${code}`);
    const tree = main.getByRole('tree', { name: 'Files' });

    await expect(tree.getByRole('button', { name: /^README\.md/ })).toContainText('M');
    await expect(main.getByText('1 file')).toBeVisible();

    const origin = main.getByTestId('pane-origin');
    await expect(origin).toContainText('main · up to date with origin/main');
    await expect(origin.getByRole('link', { name: `GitHub · ${repository}` })).toHaveAttribute(
      'href',
      `https://github.com/${repository}`
    );
    await expect(origin.getByRole('link', { name: '#7 Greet the reader' })).toBeVisible();
    await expect(origin.getByRole('link', { name: 'CI passed' })).toBeVisible();
    await expect(main.getByTestId('pane-machine')).not.toContainText('ghp_');
    await hydrated(page);
    await tree.getByRole('button', { name: 'src', exact: true }).click();
    await tree.getByRole('button', { name: /^index\.ts/ }).click();
    await tree.getByRole('button', { name: /^README\.md/ }).click();
    const openFiles = main.getByRole('tablist', { name: 'Open files' });
    await expect(openFiles.getByRole('tab')).toHaveCount(2);
    await expect(main.locator('.monaco-editor').getByText(`hello ${tag}`).first()).toBeVisible({
      timeout: 20_000,
    });

    await main.getByRole('button', { name: /^Commit/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Commit changes' });
    await expect(dialog.getByText('README.md')).toBeVisible();
    await dialog.getByLabel('Message').fill(`Greet ${tag}`);
    await dialog.getByRole('button', { name: /^Commit 1 file/ }).click();
    const done = page.getByRole('dialog', { name: 'Committed' });
    await expect(done.getByText(/Committed c0ffee/)).toBeVisible();

    expect(await machine.changed()).toBe(204);
    await expect(origin).toContainText('main · 1 to push');
    await reviewShot(page, { path: `${SHOTS}/2-committed.png`, caret: 'initial' });
    await done.getByRole('button', { name: 'Push branch' }).click();
    await expect(done.getByText(/pushed to origin\/main/)).toBeVisible();
    await done.getByRole('button', { name: 'Done' }).click();
    expect(folder.asked.find((call) => call.tool === 'git_commit')?.input).toMatchObject({
      message: `Greet ${tag}`,
    });
    expect(folder.asked.some((call) => call.tool === 'git_push')).toBe(true);
    await expect(main.getByText('Working tree clean')).toBeVisible();
    expect(await machine.changed()).toBe(204);
    await expect(origin).toContainText('main · up to date with origin/main');

    const answer = `The readme greets ${tag}.`;
    await hydrated(page);
    await page
      .getByLabel('Message')
      .filter({ visible: true })
      .fill(
        scripted('What does the readme say?', [
          toolStep('code_read_file', { path: 'README.md' }),
          { text: answer },
        ])
      );
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const call = await folder.nextTurnCall();
    expect(call).toMatchObject({ chatId, tool: 'code_read_file', input: { path: 'README.md' } });
    expect(await machine.answer(call, `README.md — lines 1-1 of 1\n1\thello ${tag}`)).toBe(204);
    // invariant: an answer is taken once.
    expect(await machine.answer(call, 'again')).toBe(404);

    await expect(main.getByText(answer)).toBeVisible({ timeout: 60_000 });

    await expect(
      page
        .locator(`a[href="/chat/${chatId}"]`)
        .filter({ visible: true })
        .locator('[data-kind="local"]')
    ).toHaveCount(1);
    await reviewShot(page, { path: `${SHOTS}/3-chat.png`, caret: 'initial' });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(main.getByText(answer)).toBeVisible();
    await expect(page.getByLabel('Message').filter({ visible: true })).toBeVisible();

    await hydrated(page);
    await page.getByRole('tab', { name: 'Code' }).click();

    await expect(main.getByText('README.md', { exact: true })).toBeVisible();
    await main.getByRole('button', { name: 'Back to files' }).click();
    await expect(main.getByTestId('chat-resume-command')).toContainText(`renkei resume ${code}`);
    await expect(tree.getByRole('button', { name: /^README\.md/ })).toBeVisible();
    await reviewShot(page, { path: `${SHOTS}/4-chat-phone-code.png`, caret: 'initial' });

    await page.goto(`/code/${spaceId}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('Connected:');
    machine.disconnect();
    await expect(main.getByTestId('code-local-machine')).toContainText('Not connected:');
    await expect(main.getByTestId('code-local-root')).toHaveText('/home/ada/site');
  } finally {
    await removeModel(page.request, modelId);
  }
});
