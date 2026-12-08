/**
 * The Renkei CLI, run for real: the `renkei` command (apps/cli) as a
 * process in a folder of its own, signed in as the test's person, against
 * this server. A message sent from the terminal runs its turn here, the
 * model's file and command calls are carried out in that folder, and the
 * reply is printed in the terminal and kept in the chat the page shows; a
 * second run picks the same chat up by its resume code, and a third holds
 * a session at the prompt. What each tool
 * answers and what the terminal prints of a turn are apps/cli's own tests.
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from './fixtures';
import { MEMORY_BASE_URL } from './constants';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';

const RENKEI = fileURLToPath(new URL('../../cli/bin/renkei.mjs', import.meta.url));

test.use({ roles: ['renkei-user', 'renkei-operator'] });

/** Run the command to its end; what it printed, and how it exited. */
function renkei(
  args: string[],
  options: { cwd: string; configDir: string; stdin?: string }
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = execFile(
      process.execPath,
      [RENKEI, ...args],
      {
        cwd: options.cwd,
        env: { ...process.env, RENKEI_CONFIG_DIR: options.configDir },
        timeout: 90_000,
      },
      (error, stdout, stderr) => done({ code: child.exitCode ?? (error ? 1 : 0), stdout, stderr })
    );
    child.stdin?.end(options.stdin ?? '');
  });
}

test('the renkei command works in its folder, and resumes the chat by its code', async ({
  page,
  person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'renkei-e2e-folder-')));
  const configDir = await mkdtemp(join(tmpdir(), 'renkei-e2e-config-'));
  const run = (args: string[], stdin?: string) =>
    renkei(args, { cwd: folder, configDir, ...(stdin ? { stdin } : {}) });

  try {
    await writeFile(join(folder, 'README.md'), `# ${tag}\n`);

    const signedIn = await run([
      'login',
      '--server',
      MEMORY_BASE_URL,
      '--session',
      person.sessionId,
    ]);
    expect(signedIn.stdout + signedIn.stderr).toContain('Signed in');

    // The folder's project, made the way the command makes one, so that its
    // chats start on this test's model rather than the organization's default.
    const made = await page.request.post('/api/code/local/projects', {
      data: { name: `CLI ${tag}` },
    });
    const { projectId } = await made.json();
    const modelSet = await page.request.patch(`/api/chat/projects/${projectId}`, {
      data: { llmModelId: modelId },
    });
    expect(modelSet.ok(), await modelSet.text()).toBe(true);
    const storeFile = join(configDir, 'cli.json');
    const stored = JSON.parse(await readFile(storeFile, 'utf8'));
    await writeFile(storeFile, JSON.stringify({ ...stored, projects: { [folder]: projectId } }));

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
    expect(first.stdout).toContain('It can read, change and delete files here');
    expect(first.stdout).toContain('code_write_file  notes/hello.md');
    expect(first.stdout).toContain('code_run  cat notes/hello.md');
    expect(first.stdout).toContain(answer);
    expect(await readFile(join(folder, 'notes/hello.md'), 'utf8')).toBe(`hello ${tag}\n`);
    const code = /renkei resume ([0-9a-f]{8})/.exec(first.stdout)?.[1];
    expect(code).toBeTruthy();

    // The page shows the same chat: its code on the project page, its reply in the thread.
    const main = page.getByRole('main');
    await page.goto(`/code/${projectId}`);
    await expect(main.getByTestId('chat-resume-code')).toHaveText(code ?? '');
    await page.goto(
      `/chat/${(await page.request.get(`/api/code/local/projects/${projectId}/chats/${code}`).then((found) => found.json())).chatId}`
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
    expect(resumed.stdout).not.toContain('It can read, change and delete files here');
    expect(resumed.stdout).toContain(second);
    await page.reload();
    await expect(main.getByText(second)).toBeVisible();

    // A session at the prompt: messages typed one after the other, then /exit.
    const third = `Typed at the prompt, ${tag}.`;
    const session = await run(
      ['resume', code ?? ''],
      `Anything else? ${stubScript([{ text: third }])}\n/exit\n`
    );
    expect(session.code, session.stdout + session.stderr).toBe(0);
    expect(session.stdout).toContain(third);

    // A code that names no chat says so and sends nothing.
    const unknown = await run(['resume', '00000000', '-p', 'hello']);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('No chat of yours in this project has the code 00000000');
  } finally {
    await removeModel(page.request, modelId);
    await rm(folder, { recursive: true, force: true });
    await rm(configDir, { recursive: true, force: true });
  }
});
