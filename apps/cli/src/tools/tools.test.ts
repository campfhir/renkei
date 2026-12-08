/**
 * The machine's tools against a real folder: what each answers the model,
 * that no file tool leaves the folder, and that a command ends when its
 * time is up or the turn is stopped.
 */

import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTool } from './index';

let root: string;
let outside: string;

const call = (tool: string, input: Record<string, unknown> = {}, signal?: AbortSignal) =>
  runTool(root, tool, input, signal);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'renkei-cli-'));
  outside = mkdtempSync(join(tmpdir(), 'renkei-out-'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'README.md'), 'hello\nworld\n');
  writeFileSync(join(root, 'src/login.ts'), 'export function login() {\n  return true;\n}\n');
  writeFileSync(join(outside, 'secret.txt'), 'not yours');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe('the file tools', () => {
  it('list a directory, folders marked and files sized', async () => {
    expect((await call('code_ls')).text).toBe('README.md (1 KB)\nsrc/');
    expect((await call('code_ls', { path: 'src' })).text).toBe('src/login.ts (1 KB)');
  });

  it('find files by glob, a bare name at any depth', async () => {
    expect((await call('code_find', { glob: 'src/**/*.ts' })).text).toBe('src/login.ts');
    expect((await call('code_find', { glob: '*.ts' })).text).toBe('src/login.ts');
    expect((await call('code_find', { glob: '*.rs' })).text).toBe('No files match.');
  });

  it('search contents and answer path:line: text', async () => {
    const found = await call('code_grep', { pattern: 'return\\s+true' });
    expect(found.text).toBe('src/login.ts:2:   return true;');
    expect((await call('code_grep', { pattern: 'a.b', fixedStrings: true })).text).toBe(
      'No matches.'
    );
    expect((await call('code_grep', { pattern: 'HELLO', caseInsensitive: true })).text).toContain(
      'README.md:1: hello'
    );
  });

  it('read a file with numbered lines, and a range of it', async () => {
    const whole = await call('code_read_file', { path: 'src/login.ts' });
    expect(whole.text).toBe(
      'src/login.ts — lines 1-4 of 4 (1 KB)\n1\texport function login() {\n2\t  return true;\n3\t}\n4\t'
    );
    const part = await call('code_read_file', { path: 'src/login.ts', startLine: 2, maxLines: 1 });
    expect(part.text).toBe('src/login.ts — lines 2-2 of 4 (1 KB)\n2\t  return true;');
  });

  it('refuse to read a binary file as text', async () => {
    writeFileSync(join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0, 0, 1]));
    expect(await call('code_read_file', { path: 'logo.png' })).toMatchObject({ isError: true });
  });

  it('write a new file with its folders, and say when one was replaced', async () => {
    expect((await call('code_write_file', { path: 'docs/a/b.md', content: '# B' })).text).toBe(
      'Created docs/a/b.md (1 KB).'
    );
    expect((await call('code_write_file', { path: 'docs/a/b.md', content: '# C' })).text).toBe(
      'Replaced docs/a/b.md (1 KB).'
    );
    expect(readFileSync(join(root, 'docs/a/b.md'), 'utf8')).toBe('# C');
  });

  it('edit one exact snippet, and refuse one that is missing or not unique', async () => {
    const edited = await call('code_edit_file', {
      path: 'src/login.ts',
      oldText: 'return true;',
      newText: 'return $1 === false;',
    });
    expect(edited.text).toBe('Edited src/login.ts (1 replacement).');
    // The new text goes in as written, not as a replacement pattern.
    expect(readFileSync(join(root, 'src/login.ts'), 'utf8')).toContain('return $1 === false;');

    expect(
      await call('code_edit_file', { path: 'src/login.ts', oldText: 'nope', newText: 'x' })
    ).toMatchObject({ isError: true });
    writeFileSync(join(root, 'twice.txt'), 'a a');
    const twice = { path: 'twice.txt', oldText: 'a', newText: 'b' };
    expect(await call('code_edit_file', twice)).toMatchObject({ isError: true });
    expect((await call('code_edit_file', { ...twice, replaceAll: true })).text).toContain(
      '2 replacements'
    );
    expect(readFileSync(join(root, 'twice.txt'), 'utf8')).toBe('b b');
  });

  it('delete and move, refusing a destination that exists', async () => {
    expect((await call('code_move_file', { from: 'README.md', to: 'docs/README.md' })).text).toBe(
      'Moved README.md to docs/README.md.'
    );
    expect(
      await call('code_move_file', { from: 'src/login.ts', to: 'docs/README.md' })
    ).toMatchObject({
      isError: true,
    });
    expect((await call('code_delete_file', { path: 'docs' })).text).toBe('Deleted docs.');
    expect(existsSync(join(root, 'docs'))).toBe(false);
  });

  it('never leave the project folder: not by .., an absolute path or a link', async () => {
    symlinkSync(outside, join(root, 'escape'));
    for (const path of ['../x.txt', join(outside, 'secret.txt'), 'escape/secret.txt']) {
      expect(await call('code_read_file', { path })).toMatchObject({ isError: true });
      expect(await call('code_write_file', { path, content: 'x' })).toMatchObject({
        isError: true,
      });
      expect(await call('code_delete_file', { path })).toMatchObject({ isError: true });
    }
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('not yours');
  });

  it('write nothing under .git, and never delete the folder itself', async () => {
    expect(await call('code_write_file', { path: '.git/config', content: 'x' })).toMatchObject({
      isError: true,
    });
    expect(await call('code_delete_file', { path: '.' })).toMatchObject({ isError: true });
    expect(existsSync(root)).toBe(true);
  });

  it('answer a failure the model can read, for a missing file or a tool it does not know', async () => {
    expect(await call('code_read_file', { path: 'nope.txt' })).toMatchObject({ isError: true });
    const unknown = await call('code_preview_start');
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('does not know the tool');
  });
});

describe('a command', () => {
  it('runs in the project folder and answers its exit code and both streams', async () => {
    const ran = await call('code_run', { command: 'cat README.md; echo oops >&2' });
    expect(ran.isError).toBe(false);
    expect(ran.text).toMatch(
      /^exit 0 \(\d+\.\ds\)\n--- stdout ---\nhello\nworld\n--- stderr ---\noops$/
    );
  });

  it('is a failure when it exits with one', async () => {
    const ran = await call('code_run', { command: 'exit 3' });
    expect(ran).toMatchObject({ isError: true });
    expect(ran.text).toContain('exit 3');
  });

  it('is killed at its time limit, with what it started', async () => {
    const ran = await call('code_run', { command: 'sleep 30 & sleep 30', timeoutSeconds: 1 });
    expect(ran.isError).toBe(true);
    expect(ran.text).toContain('TIMED OUT after 1s');
  });

  it('is killed when the turn is stopped', async () => {
    const stop = new AbortController();
    const running = call('code_run', { command: 'sleep 30' }, stop.signal);
    setTimeout(() => stop.abort(), 100);
    const ran = await running;
    expect(ran.isError).toBe(true);
    expect(ran.text).toContain('STOPPED');
  });
});

describe('the git tools', () => {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, stdio: 'pipe' }).toString();

  it('say so in a folder that is no repository', async () => {
    const status = await call('code_git_status');
    expect(status.isError).toBe(true);
    expect(status.text).toContain('not a git repository');
  });

  it('show the branch and what changed, commit, and log', async () => {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'ada@example.test');
    git('config', 'user.name', 'Ada');
    writeFileSync(join(root, '.gitignore'), 'dist/\n');
    mkdirSync(join(root, 'dist'));
    writeFileSync(join(root, 'dist/out.js'), 'built');

    const before = await call('code_git_status');
    expect(before.text).toContain('Branch: main');
    expect(before.text).toContain('?? README.md');
    // Ignored output is not a project file.
    expect((await call('code_find', { glob: '**/*.js' })).text).toBe('No files match.');

    const committed = await call('code_git_commit', { message: 'Start the project' });
    expect(committed.isError).toBe(false);
    expect((await call('code_git_status')).text).toContain('Nothing changed.');
    expect((await call('code_git_log', { max: 5 })).text).toContain('Start the project');

    const branched = await call('code_git_branch', {
      action: 'switch',
      name: 'fix-login',
      create: true,
    });
    expect(branched.isError).toBe(false);
    expect((await call('code_git_status')).text).toContain('Branch: fix-login');
  });

  it('never read a name the model wrote as an option', async () => {
    git('init', '-q', '-b', 'main');
    expect(await call('code_git_branch', { action: 'delete', name: '--all' })).toMatchObject({
      isError: true,
    });
    expect(await call('code_git_log', { ref: '--output=/tmp/x' })).toMatchObject({ isError: true });
    expect(await call('code_git_reset', { paths: ['../elsewhere'] })).toMatchObject({
      isError: true,
    });
  });

  it('list what clean would remove, and remove only when told', async () => {
    git('init', '-q', '-b', 'main');
    writeFileSync(join(root, 'scratch.tmp'), 'x');
    expect((await call('code_git_clean')).text).toContain('Would remove scratch.tmp');
    expect(existsSync(join(root, 'scratch.tmp'))).toBe(true);
    await call('code_git_clean', { dryRun: false, paths: ['scratch.tmp'] });
    expect(existsSync(join(root, 'scratch.tmp'))).toBe(false);
  });
});
