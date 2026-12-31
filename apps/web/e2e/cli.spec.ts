/**
 * The Renkei CLI, run for real: the `renkei` command (apps/cli, Go) built
 * and run as a process in a folder of its own, against this server.
 *
 * It signs in the way a person does: `renkei login` prints the page to
 * accept it on, the page shows the machine and the same code, and once
 * the person's browser has accepted — handing over their key sealed to
 * the machine — it is sent on to the loopback port the command listens
 * on, with the grant the command claims its own session with. Then a message sent from the terminal runs its turn here,
 * the model's file and command calls are carried out in that folder, and
 * the reply is printed in the terminal and kept in the chat the page
 * shows; a second run picks the same chat up by its resume code, and a
 * third holds a session at the prompt. What each tool answers and what
 * the terminal prints of a turn are apps/cli's own tests.
 */

import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { test, expect } from './fixtures';
import { APP_BASE_URL } from './constants';
import { E2E_CLI_DIST } from './server-env';
import { connectCodeHost, prepareCodeHost } from './support/code-host';
import { sealToPublicKey } from './support/crypto';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';

const CLI_SOURCE = fileURLToPath(new URL('../../cli', import.meta.url));

/** Go on this machine, or null: the command is built from source for the test. */
function goVersion(): string | null {
  try {
    return execFileSync('go', ['version'], { encoding: 'utf8' });
  } catch {
    return null;
  }
}

const HANDED_OUT = [
  ['linux', 'amd64', 'renkei-linux-amd64'],
  ['windows', 'amd64', 'renkei-windows-amd64.exe'],
] as const;

let binDir = '';
let RENKEI = '';

test.beforeAll(async () => {
  if (!goVersion()) return;
  binDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-bin-'));
  RENKEI = join(binDir, process.platform === 'win32' ? 'renkei.exe' : 'renkei');
  execFileSync('go', ['build', '-o', RENKEI, './cmd/renkei'], {
    cwd: CLI_SOURCE,
    stdio: 'inherit',
  });
  // Two builds for the server to hand out on its Connectors page, as the
  // image's build leaves all six beside the app (apps/cli/build.sh).
  for (const [goos, goarch, file] of HANDED_OUT) {
    execFileSync('go', ['build', '-o', join(E2E_CLI_DIST, file), './cmd/renkei'], {
      cwd: CLI_SOURCE,
      env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' },
      stdio: 'inherit',
    });
  }
});

test.afterAll(async () => {
  if (binDir) await rm(binDir, { recursive: true, force: true });
});

test.use({ roles: ['renkei-user', 'renkei-operator'] });

/**
 * The command's environment: a config folder of the test's own, and the
 * sign-in kept in it rather than in the keychain of whoever runs the suite.
 */
const cliEnv = (configDir: string) => ({
  ...process.env,
  RENKEI_CONFIG_DIR: configDir,
  RENKEI_KEYCHAIN: 'file',
});

/** Run the command to its end; what it printed, and how it exited. */
function renkei(
  args: string[],
  options: { cwd: string; configDir: string; stdin?: string }
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = execFile(
      RENKEI,
      args,
      {
        cwd: options.cwd,
        env: cliEnv(options.configDir),
        timeout: 90_000,
      },
      (error, stdout, stderr) => done({ code: child.exitCode ?? (error ? 1 : 0), stdout, stderr })
    );
    child.stdin?.end(options.stdin ?? '');
  });
}

/**
 * The command on a terminal of its own, where the chat takes the whole
 * screen: `script` gives it the terminal. What it has drawn so far, keys
 * to type, and its end.
 */
function screen(args: string[], options: { cwd: string; configDir: string }) {
  const command = [RENKEI, ...args].map((word) => `'${word}'`).join(' ');
  const child = spawn('script', ['-qfec', `stty rows 40 cols 120; exec ${command}`, '/dev/null'], {
    cwd: options.cwd,
    env: { ...cliEnv(options.configDir), TERM: 'xterm-256color' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let written = '';
  child.stdout.on('data', (chunk: Buffer) => {
    written += chunk.toString();
  });
  const ended = new Promise<number>((done) => child.on('close', (code) => done(code ?? 1)));
  return {
    // What the terminal shows of it: the text, less the codes that place and colour it.
    drawn: () => stripVTControlCharacters(written),
    type: (keys: string) => child.stdin.write(keys),
    ended,
    kill: () => child.kill(),
  };
}

/** Whether this machine can give the command a terminal of its own. */
function hasScript(): boolean {
  try {
    execFileSync('script', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * `renkei login`, started and left waiting for its answer: the page it
 * asks the person to open and the code it shows, once it has printed
 * them, and its end.
 */
async function startLogin(
  configDir: string,
  how: '--no-browser' | '--code' = '--no-browser',
  server = APP_BASE_URL
): Promise<{
  url: string;
  code: string;
  /** Type a line at the command's prompt. */
  type: (line: string) => void;
  ended: Promise<{ code: number; stdout: string }>;
}> {
  const child = spawn(RENKEI, ['login', '--server', server, how], {
    env: cliEnv(configDir),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  const asked = new Promise<{ url: string; code: string }>((found, failed) => {
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      const url = /(http\S+\/cli\/sign-in\/[0-9a-f-]+)/.exec(stdout)?.[1];
      const code = /code ([A-Z2-7]{5}-[A-Z2-7]{5})/.exec(stdout)?.[1];
      if (url && code) found({ url, code });
    });
    child.on('close', () => failed(new Error(`renkei login ended before asking: ${stdout}`)));
  });
  const ended = new Promise<{ code: number; stdout: string }>((done) => {
    child.on('close', (code) => done({ code: code ?? 1, stdout }));
  });
  return { ...(await asked), type: (line) => child.stdin.write(`${line}\n`), ended };
}

test('the renkei command signs in, works in its folder, and resumes the chat by its code', async ({
  page,
  person,
}, testInfo) => {
  test.skip(!goVersion(), 'the command is built from source, which needs Go');
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'renkei-e2e-folder-')));
  const configDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-config-'));
  const remote = await mkdtemp(join(tmpdir(), 'renkei-e2e-remote-'));
  const run = (args: string[], stdin?: string) =>
    renkei(args, { cwd: folder, configDir, ...(stdin ? { stdin } : {}) });

  try {
    await writeFile(join(folder, 'README.md'), `# ${tag}\n`);
    // A repository with a remote of its own on this machine, so that the
    // code pane's commit and push run the machine's own git for real.
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git(remote, 'init', '--bare', '-b', 'main');
    git(folder, 'init', '-b', 'main');
    git(folder, 'config', 'user.name', 'Ada Lovelace');
    git(folder, 'config', 'user.email', 'ada@example.com');
    git(folder, 'remote', 'add', 'origin', remote);
    git(folder, 'add', '-A');
    git(folder, 'commit', '-m', 'First');

    // Signing in: the command asks, the page shows which machine and the
    // code the terminal printed, and nothing is typed from one to the other.
    const login = await startLogin(configDir);
    const signInId = login.url.split('/').pop() ?? '';
    const main = page.getByRole('main');
    await page.goto(new URL(login.url).pathname);
    await expect(main.getByTestId('cli-sign-in-machine')).toHaveText(hostname());
    await expect(main.getByTestId('cli-sign-in-code')).toHaveText(login.code);
    // This browser was never given the person's key (the suite enrolls
    // through the routes), so the page will not offer to hand it on.
    await expect(main.getByRole('button', { name: 'Accept' })).toBeDisabled();
    // The accepting browser's part, then, done here: the person's key
    // sealed to the machine's public key.
    const asking = await (await page.request.get(`/api/cli/sign-ins/${signInId}`)).json();
    if (!person.userKey) throw new Error('the person was not enrolled');
    const accepted = await page.request.post(`/api/cli/sign-ins/${signInId}`, {
      data: {
        sealedKey: sealToPublicKey(Buffer.from(asking.publicKey, 'base64'), person.userKey),
      },
    });
    expect(accepted.ok(), await accepted.text()).toBe(true);
    // The page then sends the browser on to the command's loopback port
    // with the grant, which is how the command hears: nothing is polled.
    const { redirect } = await accepted.json();
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/accepted\?/);
    await page.goto(redirect);
    await expect(page.getByText('This machine is signed in')).toBeVisible();
    const signedIn = await login.ended;
    expect(signedIn.stdout).toContain(`Signed in to ${APP_BASE_URL}`);

    // The folder's space, made the way the command makes one, so that its
    // chats start on this test's model rather than the organization's default.
    const made = await page.request.post('/api/code/local/spaces', {
      data: { name: `CLI ${tag}` },
    });
    const { spaceId } = await made.json();
    const modelSet = await page.request.patch(`/api/spaces/${spaceId}`, {
      data: { llmModelId: modelId },
    });
    expect(modelSet.ok(), await modelSet.text()).toBe(true);
    const storeFile = join(configDir, 'cli.json');
    const stored = JSON.parse(await readFile(storeFile, 'utf8'));
    await writeFile(storeFile, JSON.stringify({ ...stored, spaces: { [folder]: spaceId } }));

    // One message from the terminal: the model writes a file and runs a command, here.
    const answer = `The note is written, ${tag}.`;
    const first = await run(
      [
        '-p',
        scripted('Write a note and show it.', [
          toolStep('code_write_file', { path: 'notes/hello.md', content: `hello ${tag}\n` }),
          toolStep('code_run', { command: 'cat notes/hello.md && git --version' }),
          { text: answer },
        ]),
      ],
      // The notice about working on this machine, accepted once per folder.
      'y\n'
    );
    expect(first.code, first.stdout + first.stderr).toBe(0);
    expect(first.stdout).toContain('Renkei will work in this folder on your machine');
    expect(first.stdout).toContain('code_write_file  notes/hello.md');
    expect(first.stdout).toContain('code_run  cat notes/hello.md');
    expect(first.stdout).toContain(answer);
    expect(await readFile(join(folder, 'notes/hello.md'), 'utf8')).toBe(`hello ${tag}\n`);
    const code = /renkei resume ([0-9a-f]{8})/.exec(first.stdout)?.[1];
    expect(code).toBeTruthy();

    // The page shows the same chat: its code on the space page, its reply in the thread.
    await page.goto(`/code/${spaceId}`);
    await expect(main.getByTestId('chat-resume-code')).toHaveText(code ?? '');
    await page.goto(
      `/chat/${(await page.request.get(`/api/code/local/spaces/${spaceId}/chats/${code}`).then((found) => found.json())).chatId}`
    );
    await expect(main.getByText(answer)).toBeVisible();
    // The command's output, as the machine answered it, is in the transcript.
    await expect(main.getByText('2 tool calls')).toBeVisible();

    // Another run, another day: the code picks the chat up, and the notice is not shown again.
    const second = `Still here, ${tag}.`;
    const resumed = await run([
      'resume',
      code ?? '',
      '-p',
      scripted('Are you still there?', [{ text: second }]),
    ]);
    expect(resumed.code, resumed.stdout + resumed.stderr).toBe(0);
    expect(resumed.stdout).toContain('Resuming');
    expect(resumed.stdout).not.toContain('Renkei will work in this folder on your machine');
    expect(resumed.stdout).toContain(second);
    await page.reload();
    await expect(main.getByText(second)).toBeVisible();
    // No machine is connected now: the chat says so, and what is sent waits.
    await expect(main.getByTestId('chat-machine-away')).toContainText('not connected');

    // A session at the prompt: messages typed one after the other, then /exit.
    const third = `Typed at the prompt, ${tag}.`;
    const session = await run(
      ['resume', code ?? ''],
      `Anything else? ${stubScript([{ text: third }])}\n/exit\n`
    );
    expect(session.code, session.stdout + session.stderr).toBe(0);
    expect(session.stdout).toContain(third);

    // On a terminal the chat takes the whole screen, and shows what the
    // page sends as well as what is typed into it. Each marker is one
    // word: a terminal is sent only the cells that change, so a sentence
    // streamed word by word never appears in what was written as one piece.
    if (hasScript()) {
      const chatId = page.url().split('/').pop() ?? '';
      // Sent from the page while no machine is connected: it waits in the
      // queue rather than starting a turn with nowhere to work.
      const waited = `waited-for-the-machine-${tag}`;
      await page.reload();
      await hydrated(page);
      await expect(main.getByTestId('chat-machine-away')).toBeVisible();
      const box = main.getByRole('textbox', { name: 'Message' }).filter({ visible: true });
      await box.fill(scripted('Pick this up when you are back.', [{ text: waited }]));
      await box.press('Enter');
      await expect(main.getByText('Pick this up when you are back.').first()).toBeVisible();
      await expect(main.getByText(waited)).toHaveCount(0);

      const full = screen(['resume', code ?? ''], { cwd: folder, configDir });
      try {
        // It opens on its banner, with the thread so far under it.
        await expect.poll(full.drawn).toContain('working in');
        await expect.poll(full.drawn).toContain(third);
        // The machine is back: it sends what waited, and the page hears of it.
        await expect.poll(full.drawn, { timeout: 30_000 }).toContain(waited);
        await expect(main.getByTestId('chat-machine-away')).toHaveCount(0);
        await expect(main.getByText(waited)).toBeVisible({ timeout: 30_000 });

        // A message sent from the page: its prompt and its reply come up here.
        const asked = `from-the-page-${tag}`;
        const heard = `heard-on-the-terminal-${tag}`;
        const sent = await page.request.post(`/api/chat/chats/${chatId}/turns`, {
          data: { text: scripted(asked, [{ text: heard }]) },
        });
        expect(sent.status(), await sent.text()).toBe(202);
        await expect.poll(full.drawn, { timeout: 30_000 }).toContain(asked);
        await expect.poll(full.drawn, { timeout: 30_000 }).toContain(heard);

        // And one typed here reaches the page.
        const typedReply = `typed-on-the-terminal-${tag}`;
        full.type(`Once more? ${stubScript([{ text: typedReply }])}\r`);
        await expect.poll(full.drawn, { timeout: 30_000 }).toContain(typedReply);
        await page.reload();
        await expect(main.getByText(typedReply)).toBeVisible();
        await expect(main.getByText(heard)).toBeVisible();

        // The space's Files tab reads the folder on this machine, through
        // the command on the line, and saves back to it.
        await page.goto(`/code/${spaceId}?tab=files`);
        await hydrated(page);
        await expect(main.getByTestId('code-local-root')).toHaveText(folder);
        await expect(main.getByTestId('code-local-machine')).toContainText('Connected');
        const tree = main.getByRole('navigation', { name: 'Space files' });
        await expect(tree.getByRole('button', { name: 'notes', exact: true })).toBeVisible();
        await tree.getByRole('button', { name: 'README.md', exact: true }).click();
        const editor = main.locator('.monaco-editor');
        await expect(editor).toBeVisible({ timeout: 20_000 });
        await expect(editor.getByText(tag).first()).toBeVisible();
        const save = main.getByRole('button', { name: 'Save', exact: true });
        await expect(save).toBeDisabled();
        await editor.locator('.view-lines').click();
        await page.keyboard.press('Control+End');
        // One input, not a key at a time: the editor drops a key now and
        // then when they come in a burst.
        await page.keyboard.insertText('edited from the page');
        // The save is held at the browser's edge while the test looks: the
        // spinner says it is being written there.
        let letGo = () => {};
        const held = new Promise<void>((done) => (letGo = done));
        await page.route('**/files/content', async (route) => {
          if (route.request().method() === 'PUT') await held;
          await route.continue();
        });
        await save.click();
        const status = main.getByTestId('local-files-status');
        await expect(status).toContainText('Writing to README.md on');
        await expect(status.locator('.animate-spin')).toBeVisible();
        await expect(save).toBeDisabled();
        letGo();
        await expect(status).toContainText('Saved on');
        await page.unroute('**/files/content');
        expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe(
          `# ${tag}\nedited from the page`
        );
        // A file made on the machine shows up without a reload.
        await writeFile(join(folder, 'made-on-disk.txt'), 'hello\n');
        await expect(
          tree.getByRole('button', { name: 'made-on-disk.txt', exact: true })
        ).toBeVisible({ timeout: 15_000 });

        // Beside the chat, the code pane: what changed since the last
        // commit, committed and pushed by the machine's own git.
        await page.goto(`/chat/${chatId}`);
        const paneTree = main.getByRole('tree', { name: 'Files' });
        await expect(paneTree.getByRole('button', { name: /^README\.md/ })).toContainText('M');
        await hydrated(page);
        await main
          .getByRole('button', { name: /^Commit/ })
          .filter({ visible: true })
          .first()
          .click();
        const dialog = page.getByRole('dialog', { name: 'Commit changes' });
        await dialog.getByLabel('Message').fill(`From the page ${tag}`);
        await dialog.getByRole('button', { name: /^Commit \d+ files/ }).click();
        const done = page.getByRole('dialog', { name: 'Committed' });
        await expect(done.getByText(/^Committed [0-9a-f]{7}/)).toBeVisible();
        await done.getByRole('button', { name: 'Push branch' }).click();
        await expect(done.getByText(/pushed to origin\/main/)).toBeVisible({ timeout: 30_000 });
        await done.getByRole('button', { name: 'Done' }).click();
        await expect(main.getByText('Working tree clean')).toBeVisible();
        expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe(`From the page ${tag}`);
        expect(git(remote, 'show', 'main:made-on-disk.txt')).toBe('hello');

        // The box's controls are commands: the models to pick from, and the one picked.
        full.type('/model\r');
        await expect.poll(full.drawn).toContain('Up and Down choose');
        full.type('\r');
        await expect.poll(full.drawn).toContain('Model: Stub model');
        full.type('/exit\r');
        expect(await full.ended).toBe(0);
        expect(full.drawn()).toContain(`renkei resume ${code}`);
      } finally {
        full.kill();
      }
    }

    // A code that names no chat says so and sends nothing.
    const unknown = await run(['resume', '00000000', '-p', 'hello']);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('No chat of yours in this space has the code 00000000');
  } finally {
    await removeModel(page.request, modelId);
    await rm(folder, { recursive: true, force: true });
    await rm(remote, { recursive: true, force: true });
    await rm(configDir, { recursive: true, force: true });
  }
});

test('a sign-in denied on its page leaves the machine signed out', async ({ page, person }) => {
  // Whoever denies is signed in: the page is behind the sign-in like any other.
  expect(person.subject).toBeTruthy();
  test.skip(!goVersion(), 'the command is built from source, which needs Go');
  const configDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-config-'));
  try {
    const login = await startLogin(configDir);
    const main = page.getByRole('main');
    await page.goto(new URL(login.url).pathname);
    await expect(main.getByTestId('cli-sign-in-code')).toHaveText(login.code);
    await hydrated(page);
    await main.getByRole('button', { name: 'Deny' }).click();
    // Deny sends the browser to the command too, so it stops waiting at once.
    await expect(page.getByText('Denied. This machine was not signed in.')).toBeVisible();
    const ended = await login.ended;
    expect(ended.code).toBe(1);
    const kept = await readFile(join(configDir, 'cli.json'), 'utf8').catch(() => '{}');
    expect(JSON.parse(kept).session ?? '').toBe('');
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

test('the Connectors page offers the build for the computer the browser is on', async ({
  page,
  request,
  person,
}) => {
  test.skip(!goVersion(), 'the builds handed out are made from source, which needs Go');
  expect(person.subject).toBeTruthy();
  // With no code host connected there is nothing for the CLI to work in:
  // neither it nor Code is offered.
  await page.goto('/preferences/connectors');
  const card = page.getByRole('main').getByTestId('cli-card');
  await expect(page.getByRole('heading', { name: 'For developers' })).toBeVisible();
  await expect(card).toHaveCount(0);
  const menu = page.getByRole('navigation', { name: 'Application' });
  await expect(menu.getByRole('link', { name: 'Bots', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Code', exact: true })).toHaveCount(0);

  await prepareCodeHost(request);
  await connectCodeHost(page, 'github');
  await expect(menu.getByRole('link', { name: 'Code', exact: true })).toBeVisible();
  await hydrated(page);
  await expect(card.getByRole('heading', { name: 'Renkei CLI' })).toBeVisible();
  await card.getByTestId('cli-card-open').click();

  const dialog = page.getByRole('dialog', { name: 'Download the Renkei CLI' });
  const build = dialog.getByLabel('Build');
  // The dialog opens on the build for this browser's machine: the suite's
  // browser says it is Windows on x86-64 (Playwright's Desktop Chrome).
  await expect(build).toHaveValue('renkei-windows-amd64.exe');
  await expect(dialog.getByTestId('cli-build-fit')).toContainText('the computer you are on');
  const download = dialog.getByTestId('cli-download');
  await expect(download).toHaveAttribute('href', '/api/cli/downloads/renkei-windows-amd64.exe');
  // Only the builds the server has are offered.
  await expect(build.locator('option')).toHaveText(['Linux (x86-64)', 'Windows (x86-64)']);

  // Another machine's build is a pick away, with its own lines to paste.
  await build.selectOption('renkei-linux-amd64');
  await expect(dialog.getByTestId('cli-build-fit')).toContainText('Pick the system');
  await expect(dialog.getByTestId('cli-install')).toContainText(
    `renkei login --server ${APP_BASE_URL}`
  );
  await build.selectOption('renkei-windows-amd64.exe');

  // The download is the executable itself, to anybody: an install line has no session.
  const [saved] = await Promise.all([page.waitForEvent('download'), download.click()]);
  expect(saved.suggestedFilename()).toBe('renkei-windows-amd64.exe');
  const stream = await saved.createReadStream();
  const head: Buffer = await new Promise((resolve, reject) => {
    stream.once('data', (chunk: Buffer) => resolve(chunk));
    stream.once('error', reject);
  });
  expect(head.subarray(0, 2).toString('latin1')).toBe('MZ');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the server hands out only builds of the command', async ({ page, person }) => {
  expect(person.subject).toBeTruthy();
  // One there is no file for, and a name that is not a build's at all.
  const missing = await page.request.get('/api/cli/downloads/renkei-darwin-amd64');
  expect(missing.status()).toBe(404);
  const notOne = await page.request.get('/api/cli/downloads/..%2Fpackage.json');
  expect(notOne.status()).toBe(404);
});

test('a remote machine signs in with the code its sign-in page shows', async ({ page, person }) => {
  test.skip(!goVersion(), 'the command is built from source, which needs Go');
  const configDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-config-'));
  try {
    // `--code`: the command opens no loopback port, so there is nowhere to send the browser.
    const login = await startLogin(configDir, '--code');
    const signInId = login.url.split('/').pop() ?? '';
    const asking = await (await page.request.get(`/api/cli/sign-ins/${signInId}`)).json();
    if (!person.userKey) throw new Error('the person was not enrolled');
    // The accepting browser's part (see the first test): answered a code, not an address.
    const accepted = await page.request.post(`/api/cli/sign-ins/${signInId}`, {
      data: {
        sealedKey: sealToPublicKey(Buffer.from(asking.publicKey, 'base64'), person.userKey),
      },
    });
    const answer = await accepted.json();
    expect(answer.redirect).toBeUndefined();
    expect(answer.code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);

    // A typo is refused and can be tried again; the code is forgiven its case and dash.
    login.type('AAAAA-AAAAA');
    login.type(answer.code.toLowerCase().replace('-', ' '));
    const ended = await login.ended;
    expect(ended.stdout).toContain('That is not the code the page is showing.');
    expect(ended.stdout).toContain(`Signed in to ${APP_BASE_URL}`);
    expect(ended.code).toBe(0);
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
});

/**
 * A stand-in for the network between the command and the server: a port
 * that passes every connection through to the server, and can be taken
 * down — every connection cut, new ones refused — and put back on the
 * same port, as a server restarting or a laptop losing its Wi-Fi looks
 * to the command.
 */
async function cuttableLink(): Promise<{
  url: string;
  down(): Promise<void>;
  up(): Promise<void>;
  /** The next request whose first line has `marker` reaches the server; its answer never comes back. */
  loseAnswerTo(marker: string): void;
  /** The first lines of the requests carried so far, and which had their answers lost. */
  carried: { line: string; lost: boolean }[];
}> {
  const target = new URL(APP_BASE_URL);
  const sockets = new Set<Socket>();
  let server: Server | null = null;
  let port = 0;
  let losing: string | null = null;
  const carried: { line: string; lost: boolean }[] = [];
  const up = () =>
    new Promise<void>((done) => {
      server = createServer((incoming) => {
        const outgoing = connect(Number(target.port), target.hostname);
        const cut = () => {
          incoming.destroy();
          outgoing.destroy();
        };
        for (const socket of [incoming, outgoing]) {
          sockets.add(socket);
          socket.on('close', () => sockets.delete(socket));
          socket.on('error', cut);
        }
        // This connection's answer is to be lost once its request is in.
        let swallow = false;
        incoming.on('data', (chunk: Buffer) => {
          const firstLine = chunk.toString('latin1').split('\r\n', 1)[0] ?? '';
          const isRequest = /^[A-Z]+ \/\S* HTTP\/1\.1$/.test(firstLine);
          const lose = isRequest && losing !== null && firstLine.includes(losing);
          if (lose) {
            losing = null;
            swallow = true;
          }
          if (isRequest) carried.push({ line: firstLine, lost: lose });
          outgoing.write(chunk);
        });
        outgoing.on('data', (chunk: Buffer) => {
          if (swallow) cut();
          else incoming.write(chunk);
        });
        incoming.on('end', () => outgoing.end());
        outgoing.on('end', () => incoming.end());
      });
      server.listen(port, '127.0.0.1', () => {
        const address = server?.address();
        if (address && typeof address === 'object') port = address.port;
        done();
      });
    });
  const down = () =>
    new Promise<void>((done) => {
      for (const socket of sockets) socket.destroy();
      if (server) server.close(() => done());
      else done();
    });
  await up();
  return {
    url: `http://127.0.0.1:${port}`,
    down,
    up,
    loseAnswerTo: (marker) => {
      losing = marker;
    },
    carried,
  };
}

test('the full screen rides out the server being unreachable and takes up its chat when it is back', async ({
  page,
  person,
}, testInfo) => {
  test.skip(!goVersion(), 'the command is built from source, which needs Go');
  test.skip(!hasScript(), 'the full screen needs a terminal of its own');
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'renkei-e2e-folder-')));
  const configDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-config-'));
  const link = await cuttableLink();
  try {
    // Signed in to the server by way of the link: everything the command
    // does from here goes through it.
    const login = await startLogin(configDir, '--code', link.url);
    const signInId = login.url.split('/').pop() ?? '';
    const asking = await (await page.request.get(`/api/cli/sign-ins/${signInId}`)).json();
    if (!person.userKey) throw new Error('the person was not enrolled');
    const accepted = await page.request.post(`/api/cli/sign-ins/${signInId}`, {
      data: {
        sealedKey: sealToPublicKey(Buffer.from(asking.publicKey, 'base64'), person.userKey),
      },
    });
    login.type((await accepted.json()).code);
    expect((await login.ended).code).toBe(0);

    const made = await page.request.post('/api/code/local/spaces', {
      data: { name: `Link ${tag}` },
    });
    const { spaceId } = await made.json();
    await page.request.patch(`/api/spaces/${spaceId}`, {
      data: { llmModelId: modelId },
    });
    const storeFile = join(configDir, 'cli.json');
    const stored = JSON.parse(await readFile(storeFile, 'utf8'));
    await writeFile(
      storeFile,
      JSON.stringify({ ...stored, spaces: { [folder]: spaceId }, accepted: [folder] })
    );
    const opened = await renkei(['-p', scripted('Hello.', [{ text: `first-${tag}` }])], {
      cwd: folder,
      configDir,
    });
    expect(opened.code, opened.stdout + opened.stderr).toBe(0);
    const code = /renkei resume ([0-9a-f]{8})/.exec(opened.stdout)?.[1] ?? '';
    const { chatId } = await (
      await page.request.get(`/api/code/local/spaces/${spaceId}/chats/${code}`)
    ).json();

    const full = screen(['resume', code], { cwd: folder, configDir });
    try {
      await expect.poll(full.drawn).toContain(`first-${tag}`);

      // The server goes away: the screen says so, and what is typed waits here.
      await link.down();
      await expect.poll(full.drawn, { timeout: 30_000 }).toContain('Cannot reach');
      const held = `held-${tag}`;
      full.type(`Typed while it was away. ${stubScript([{ text: held }])}\r`);
      await expect.poll(full.drawn).toContain('Waiting for the server (1)');

      // Meanwhile the page queues a message of its own on the server.
      const fromPage = `queued-on-the-page-${tag}`;
      const queued = await page.request.put(`/api/chat/chats/${chatId}/queue`, {
        data: {
          queue: [
            {
              id: 1,
              kind: 'message',
              input: { text: scripted('From the page.', [{ text: fromPage }]), attachments: [] },
            },
          ],
        },
      });
      expect(queued.ok(), await queued.text()).toBe(true);

      // Back: the screen takes up the server's queue with its own message
      // in it, sends its own first, then the page's, and the page's thread
      // has both replies.
      await link.up();
      await expect.poll(full.drawn, { timeout: 60_000 }).toContain(held);
      await expect.poll(full.drawn, { timeout: 60_000 }).toContain(fromPage);
      await page.goto(`/chat/${chatId}`);
      const main = page.getByRole('main');
      await expect(main.getByText(held)).toBeVisible();
      await expect(main.getByText(fromPage)).toBeVisible();
      const order = await main.getByText(/^(held|queued-on-the-page)-/).allInnerTexts();
      expect(order).toEqual([held, fromPage]);

      // A send that reaches the server and loses its answer on the way
      // back: the screen holds it and tries again under the same id, and
      // the server answers with the turn it already started. The message
      // is in the chat once, and so is its reply.
      const once = `answered-once-${tag}`;
      const turnsMarker = `POST /api/chat/chats/${chatId}/turns `;
      const sentBefore = link.carried.length;
      link.loseAnswerTo(turnsMarker);
      full.type(`Did this go through? ${stubScript([{ text: once }])}\r`);
      await expect.poll(full.drawn, { timeout: 60_000 }).toContain(once);
      await expect(async () => {
        const read = await page.request.get(`/api/chat/chats/${chatId}`);
        const body = JSON.stringify(await read.json());
        // In the thread once, and no longer waiting in the queue to go again.
        expect(body.split('Did this go through?').length - 1).toBe(1);
      }).toPass({ timeout: 30_000 });
      // It was lost, and posted again: the same send, twice, and one turn.
      const sends = link.carried
        .slice(sentBefore)
        .filter((request) => request.line.includes(turnsMarker));
      expect(sends.filter((request) => request.lost)).toHaveLength(1);
      expect(sends.length).toBeGreaterThanOrEqual(2);
      await page.reload();
      await expect(main.getByText('Did this go through?')).toHaveCount(1);
      await expect(main.getByText(once)).toHaveCount(1);

      full.type('/exit\r');
      expect(await full.ended).toBe(0);
    } finally {
      full.kill();
    }
  } finally {
    await link.down();
    await removeModel(page.request, modelId);
    await rm(folder, { recursive: true, force: true });
    await rm(configDir, { recursive: true, force: true });
  }
});
