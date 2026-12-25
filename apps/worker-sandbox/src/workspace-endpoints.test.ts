/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-explicit-any */
/**
 * The workspace verbs over the wire: closed when not enabled, scoped to
 * the caller's own row, a credential never echoed, and — the property the
 * feature stands on — a secret's value masked out of a command's output
 * and a file's contents alike. Stores are mocked; the checkout is a real
 * temporary directory.
 */

jest.mock('./workspace-store', () => ({
  getWorkspace: jest.fn(),
  listWorkspaces: jest.fn(),
  countWorkspaces: jest.fn(),
  insertWorkspace: jest.fn(),
  setWorkspaceStatus: jest.fn(),
  touchWorkspace: jest.fn(),
  deleteWorkspace: jest.fn(),
  listExpiredWorkspaces: jest.fn(),
  deleteWorkspaceById: jest.fn(),
  getWorkspaceById: jest.fn(),
  listWorktrees: jest.fn(),
  listWorktreesOf: jest.fn(),
}));

jest.mock('./env-secrets-store', () => ({
  listSealedEnv: jest.fn(),
  touchEnvSecretsUsed: jest.fn(),
  listEnvSecrets: jest.fn(),
  countEnvSecrets: jest.fn(),
  hasEnvSecret: jest.fn(),
  upsertEnvSecret: jest.fn(),
  deleteEnvSecret: jest.fn(),
}));

import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSandboxServer } from './server';
import { ALL_ORG_FEATURES } from './features';
import { createWorkspaceHandlers } from './workspace-endpoints';
import {
  ORPHAN_GRACE_MS,
  identityFor,
  setWorkspacesRootForTests,
  workspaceDir,
} from './workspaces';
import { resetEnvSecretsKeyForTests, sealEnvValue, envSecretsKey } from './env-secrets';
import { appears } from './test-support/appears';

const workspaceStore = jest.requireMock<Record<string, jest.Mock>>('./workspace-store');
const envStore = jest.requireMock<Record<string, jest.Mock>>('./env-secrets-store');

const API_KEY = 'test-worker-key';
const TARGET = { subject: 'alice' };
const STORAGE_KEY = 'tenant-1/hash/ws-1';

let root: string;
let enabledServer: Server;
let disabledServer: Server;
let enabledBase: string;
let disabledBase: string;

function readyWorkspace() {
  return {
    id: 'ws-1',
    subject: 'alice',
    provider: 'atlassian-bitbucket',
    repoFullName: 'acme/demo',
    branch: 'main',
    storageKey: STORAGE_KEY,
    parentId: null,
    status: 'ready',
    error: null,
    sizeBytes: 10,
    createdAt: new Date(),
    lastUsedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function post(
  base: string,
  op: string,
  body: unknown
): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}/v1/${op}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

beforeAll(async () => {
  process.env.SANDBOX_ENV_SECRETS_KEY = Buffer.alloc(32, 3).toString('base64');
  resetEnvSecretsKeyForTests();
  root = await mkdtemp(join(tmpdir(), 'renkei-wse-'));
  setWorkspacesRootForTests(root);
  const dir = workspaceDir(STORAGE_KEY);
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(root, 'tenant-1', 'hash', 'home'), { recursive: true });
  await writeFile(join(dir, 'src', 'config.ts'), 'export const token = "tok-abc123";\n');
  enabledServer = createSandboxServer({
    apiKeys: [API_KEY],
    workspaces: true,
    orgFeatures: async () => ALL_ORG_FEATURES,
  });
  disabledServer = createSandboxServer({ apiKeys: [API_KEY] });
  enabledBase = await listen(enabledServer);
  disabledBase = await listen(disabledServer);
});

afterAll(async () => {
  await new Promise((resolve) => enabledServer.close(resolve));
  await new Promise((resolve) => disabledServer.close(resolve));
  await rm(root, { recursive: true, force: true });
  delete process.env.SANDBOX_ENV_SECRETS_KEY;
  resetEnvSecretsKeyForTests();
});

beforeEach(() => {
  jest.clearAllMocks();
  workspaceStore.getWorkspace.mockImplementation(async (target: { subject: string }, id: string) =>
    target.subject === 'alice' && id === 'ws-1' ? readyWorkspace() : undefined
  );
  workspaceStore.touchWorkspace.mockResolvedValue(undefined);
  envStore.touchEnvSecretsUsed.mockResolvedValue(undefined);
  envStore.listSealedEnv.mockResolvedValue([
    { id: 'e1', name: 'NPM_TOKEN', sealed: sealEnvValue('tok-abc123', envSecretsKey()!) },
  ]);
});

describe('when workspaces are not enabled', () => {
  it('answers every workspace and env verb 503', async () => {
    expect((await post(disabledBase, 'workspaces/list', TARGET)).status).toBe(503);
    expect((await post(disabledBase, 'env/list', TARGET)).status).toBe(503);
  });
});

describe('scope', () => {
  it('does not find another caller’s workspace', async () => {
    const result = await post(enabledBase, 'workspaces/read', {
      subject: 'mallory',
      id: 'ws-1',
      path: 'src/config.ts',
    });
    expect(result.status).toBe(404);
  });

  it('refuses a path outside the checkout', async () => {
    const result = await post(enabledBase, 'workspaces/read', {
      ...TARGET,
      id: 'ws-1',
      path: '../../etc/passwd',
    });
    expect(result.status).toBe(400);
    expect(result.json.error.type).toBe('bad_path');
  });
});

describe('a checkout that vanished from disk', () => {
  it('marks the workspace failed and says to clone again, on any verb', async () => {
    workspaceStore.getWorkspace.mockImplementation(
      async (target: { subject: string }, id: string) =>
        target.subject === 'alice' && id === 'ws-gone'
          ? { ...readyWorkspace(), id: 'ws-gone', storageKey: 'tenant-1/hash/ws-gone' }
          : undefined
    );
    workspaceStore.setWorkspaceStatus.mockResolvedValue(undefined);
    for (const op of ['workspaces/git-status', 'workspaces/exec']) {
      const result = await post(enabledBase, op, { ...TARGET, id: 'ws-gone', command: 'true' });
      expect(result.status).toBe(409);
      expect(result.json.error.type).toBe('not_ready');
      expect(result.json.error.message).toMatch(/checkout is gone .*clones the repository again/);
      // The caller's directory (tenant-1/hash) is there: only this checkout was removed.
      expect(result.json.error.message).toMatch(
        /checkout alone was removed \(worker \S+, up \S+\)/
      );
    }
    expect(workspaceStore.setWorkspaceStatus).toHaveBeenCalledWith('ws-gone', 'failed', {
      error: expect.stringContaining('no longer on the worker'),
    });
  });

  it('says when this worker never had the space at all', async () => {
    workspaceStore.getWorkspace.mockImplementation(
      async (target: { subject: string }, id: string) =>
        target.subject === 'alice' && id === 'ws-elsewhere'
          ? { ...readyWorkspace(), id: 'ws-elsewhere', storageKey: 'tenant-1/other-hash/ws-1' }
          : undefined
    );
    workspaceStore.setWorkspaceStatus.mockResolvedValue(undefined);
    const result = await post(enabledBase, 'workspaces/ls', { ...TARGET, id: 'ws-elsewhere' });
    expect(result.status).toBe(409);
    expect(result.json.error.message).toMatch(
      /no files for this space at all.*moved to this instance from one that stopped answering/
    );
  });

  it('names the worker that answers, on every workspace it describes', async () => {
    const result = await post(enabledBase, 'workspaces/get', { ...TARGET, id: 'ws-1' });
    expect(result.status).toBe(200);
    expect(result.json.workspace.worker).toEqual(expect.any(String));
    expect(result.json.workspace.worker).not.toBe('');
  });
});

describe('the sweep across instances', () => {
  it('removes only what is on this disk, leaves a fresh row for its own instance, drops an orphan', async () => {
    const here = 'hash/ws-expired-here';
    await mkdir(join(workspaceDir(here), 'src'), { recursive: true });
    const expired = (id: string, storageKey: string, expiredAgoMs: number) => ({
      ...readyWorkspace(),
      id,
      storageKey,
      expiresAt: new Date(Date.now() - expiredAgoMs),
    });
    workspaceStore.listExpiredWorkspaces.mockResolvedValue([
      expired('ws-expired-here', here, 60_000),
      expired('ws-elsewhere-fresh', 'hash/ws-elsewhere-fresh', 60_000),
      expired('ws-elsewhere-orphan', 'hash/ws-elsewhere-orphan', ORPHAN_GRACE_MS + 60_000),
    ]);
    workspaceStore.deleteWorkspaceById.mockResolvedValue(undefined);
    workspaceStore.listWorktreesOf.mockResolvedValue([]);
    await createWorkspaceHandlers({
      capable: true,
      enabledFor: async () => true,
    }).sweep(10);
    const deleted = workspaceStore.deleteWorkspaceById.mock.calls.map((call) => call[0]);
    expect(deleted.sort()).toEqual(['ws-elsewhere-orphan', 'ws-expired-here']);
    await expect(readFile(join(workspaceDir(here), 'src'))).rejects.toThrow();
  });
});

describe('secrets never leave as text', () => {
  it('masks a value a command prints', async () => {
    const result = await post(enabledBase, 'workspaces/exec', {
      ...TARGET,
      id: 'ws-1',
      command: 'echo "token is $NPM_TOKEN"; echo "$NPM_TOKEN" >&2',
    });
    expect(result.status).toBe(200);
    expect(result.json.exitCode).toBe(0);
    expect(result.json.stdout).toBe('token is ••••••\n');
    expect(result.json.stderr).toBe('••••••\n');
    expect(envStore.touchEnvSecretsUsed).toHaveBeenCalledWith(['e1']);
  });

  it('masks a value sitting in a file and in a grep match', async () => {
    const read = await post(enabledBase, 'workspaces/read', {
      ...TARGET,
      id: 'ws-1',
      path: 'src/config.ts',
    });
    expect(read.status).toBe(200);
    expect(read.json.text).toBe('export const token = "••••••";\n');
    expect(read.json.totalLines).toBe(2);
    const grep = await post(enabledBase, 'workspaces/grep', {
      ...TARGET,
      id: 'ws-1',
      pattern: 'token',
    });
    expect(grep.status).toBe(200);
    expect(grep.json.matches[0].text).toBe('export const token = "••••••";');
  });
});

describe('a command whose caller goes away', () => {
  it('is killed when the request is dropped mid-run, instead of running to its timeout', async () => {
    const controller = new AbortController();
    // The command writes down its shell's and its sleep's process ids in a
    // directory of its own that the caller's uid can reach and write,
    // outside the checkout: written to one side and moved into place, so the
    // file appears whole.
    const marks = await mkdtemp(join(tmpdir(), 'renkei-wse-marks-'));
    await chmod(marks, 0o777);
    const begun = join(marks, 'started');
    const request = fetch(`${enabledBase}/v1/workspaces/exec`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        subject: 'alice',
        id: 'ws-1',
        command: `sleep 30 & echo "$$ $!" > ${JSON.stringify(`${begun}.part`)}; mv ${JSON.stringify(`${begun}.part`)} ${JSON.stringify(begun)}; wait; echo never`,
        timeoutMs: 60_000,
      }),
      signal: controller.signal,
    }).catch(() => null);
    // The command has started before the caller walks away.
    await appears(begun, request);
    const pids = (await readFile(begun, 'utf8')).trim().split(' ').map(Number);
    expect(pids).toHaveLength(2);
    expect(pids.every(alive)).toBe(true);
    controller.abort();
    await request;
    // Nothing here kills it: the dropped request alone ends the shell and
    // its sleep, within the kill grace rather than after 30 s.
    const started = Date.now();
    while (pids.some(alive) && Date.now() - started < 5_000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(pids.filter(alive)).toEqual([]);
    await rm(marks, { recursive: true, force: true });
  });
});

/**
 * Whether a process still runs, asked without signalling it: a process of
 * another uid answers EPERM to signal 0 while it lives, ESRCH once gone.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

describe('editing', () => {
  it('replaces exactly one occurrence and reports ambiguity', async () => {
    await writeFile(join(workspaceDir(STORAGE_KEY), 'a.txt'), 'one two one\n');
    const ambiguous = await post(enabledBase, 'workspaces/edit', {
      ...TARGET,
      id: 'ws-1',
      path: 'a.txt',
      oldText: 'one',
      newText: 'uno',
    });
    expect(ambiguous.status).toBe(409);
    const edited = await post(enabledBase, 'workspaces/edit', {
      ...TARGET,
      id: 'ws-1',
      path: 'a.txt',
      oldText: 'two',
      newText: 'dos',
    });
    expect(edited.status).toBe(200);
    const read = await post(enabledBase, 'workspaces/read', {
      ...TARGET,
      id: 'ws-1',
      path: 'a.txt',
    });
    expect(read.json.text).toBe('one dos one\n');
    expect(
      (
        await post(enabledBase, 'workspaces/write', {
          ...TARGET,
          id: 'ws-1',
          path: '.git/config',
          content: 'x',
        })
      ).status
    ).toBe(400);
  });
});

describe('removing and renaming', () => {
  it('removes a file, then answers 404 for a second removal', async () => {
    await writeFile(join(workspaceDir(STORAGE_KEY), 'gone.txt'), 'bye\n');
    const removed = await post(enabledBase, 'workspaces/rm', {
      ...TARGET,
      id: 'ws-1',
      path: 'gone.txt',
    });
    expect(removed.status).toBe(200);
    expect(removed.json).toEqual({ path: 'gone.txt', deleted: true });
    const again = await post(enabledBase, 'workspaces/rm', {
      ...TARGET,
      id: 'ws-1',
      path: 'gone.txt',
    });
    expect(again.status).toBe(404);
  });

  it('refuses to remove .git', async () => {
    const result = await post(enabledBase, 'workspaces/rm', {
      ...TARGET,
      id: 'ws-1',
      path: '.git/config',
    });
    expect(result.status).toBe(400);
  });

  it('renames a file into a new folder', async () => {
    await writeFile(join(workspaceDir(STORAGE_KEY), 'before.txt'), 'stays the same\n');
    const moved = await post(enabledBase, 'workspaces/mv', {
      ...TARGET,
      id: 'ws-1',
      from: 'before.txt',
      to: 'moved/after.txt',
    });
    expect(moved.status).toBe(200);
    expect(moved.json).toEqual({ from: 'before.txt', to: 'moved/after.txt' });
    const read = await post(enabledBase, 'workspaces/read', {
      ...TARGET,
      id: 'ws-1',
      path: 'moved/after.txt',
    });
    expect(read.json.text).toBe('stays the same\n');
  });

  it('refuses to rename onto an existing file', async () => {
    await writeFile(join(workspaceDir(STORAGE_KEY), 'one.txt'), '1\n');
    await writeFile(join(workspaceDir(STORAGE_KEY), 'two.txt'), '2\n');
    const result = await post(enabledBase, 'workspaces/mv', {
      ...TARGET,
      id: 'ws-1',
      from: 'one.txt',
      to: 'two.txt',
    });
    expect(result.status).toBe(409);
  });

  it('creates a folder with mkdir -p semantics, idempotent on a second call', async () => {
    const made = await post(enabledBase, 'workspaces/mkdir', {
      ...TARGET,
      id: 'ws-1',
      path: 'some_dir/some_other_dir',
    });
    expect(made.status).toBe(200);
    expect(made.json).toEqual({ path: 'some_dir/some_other_dir', created: true });
    const listed = await post(enabledBase, 'workspaces/ls', {
      ...TARGET,
      id: 'ws-1',
      path: 'some_dir',
    });
    expect(listed.json.entries).toContainEqual(
      expect.objectContaining({ path: 'some_dir/some_other_dir', kind: 'dir' })
    );
    const again = await post(enabledBase, 'workspaces/mkdir', {
      ...TARGET,
      id: 'ws-1',
      path: 'some_dir/some_other_dir',
    });
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ path: 'some_dir/some_other_dir', created: false });
  });

  it('refuses a folder path that traverses outside the workspace', async () => {
    const result = await post(enabledBase, 'workspaces/mkdir', {
      ...TARGET,
      id: 'ws-1',
      path: '../escape',
    });
    expect(result.status).toBe(400);
    expect(result.json.error.type).toBe('bad_path');
  });

  it('refuses to create a folder where a file already exists', async () => {
    await writeFile(join(workspaceDir(STORAGE_KEY), 'already-a-file.txt'), 'x\n');
    const result = await post(enabledBase, 'workspaces/mkdir', {
      ...TARGET,
      id: 'ws-1',
      path: 'already-a-file.txt',
    });
    expect(result.status).toBe(409);
  });
});

describe('git-diff', () => {
  it('diffs tracked changes and untracked files against HEAD with counts', async () => {
    const dir = workspaceDir(STORAGE_KEY);
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: dir,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@x',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@x',
        },
        stdio: 'pipe',
      });
    git('init', '-q', '-b', 'main');
    await writeFile(join(dir, 'tracked.txt'), 'one\ntwo\nthree\n');
    await writeFile(join(dir, 'gone.txt'), 'bye\n');
    git('add', 'tracked.txt', 'gone.txt');
    git('commit', '-q', '-m', 'base');
    await writeFile(join(dir, 'tracked.txt'), 'one\n2\nthree\nfour\n');
    await writeFile(join(dir, 'fresh.txt'), 'new\n');
    await rm(join(dir, 'gone.txt'));
    // Under root the worker drops git to the caller's uid, which must be
    // able to reach the checkout the way a real clone (owned by it) is.
    const identity = identityFor(TARGET);
    if (identity) {
      for (const parent of [root, join(root, 'tenant-1'), join(root, 'tenant-1', 'hash')]) {
        await chmod(parent, 0o755);
      }
      execFileSync('chown', ['-R', `${identity.uid}:${identity.gid}`, dir], { stdio: 'pipe' });
    }
    const result = await post(enabledBase, 'workspaces/git-diff', {
      ...TARGET,
      id: 'ws-1',
      context: 1,
    });
    expect(result.status).toBe(200);
    expect(result.json.branch).toBe('main');
    expect(result.json.truncated).toBe(false);
    expect(result.json.files).toEqual(
      expect.arrayContaining([
        { path: 'tracked.txt', added: 2, deleted: 1, status: 'modified' },
        { path: 'fresh.txt', added: 1, deleted: 0, status: 'untracked' },
        { path: 'gone.txt', added: 0, deleted: 1, status: 'deleted' },
      ])
    );
    expect(result.json.diff).toContain('+++ b/tracked.txt');
    expect(result.json.diff).toContain('@@ -1,3 +1,4 @@');
    expect(result.json.diff).toContain('--- /dev/null');
    expect(result.json.diff).toContain('+new');
    const narrowed = await post(enabledBase, 'workspaces/git-diff', {
      ...TARGET,
      id: 'ws-1',
      paths: ['fresh.txt'],
    });
    expect(narrowed.json.files).toEqual([
      { path: 'fresh.txt', added: 1, deleted: 0, status: 'untracked' },
    ]);
    expect(narrowed.json.diff).not.toContain('tracked.txt');
  });
});

describe('git-show', () => {
  it('answers one commit by its hash: header, diff with counts, and whether it was pushed', async () => {
    // The repository git-diff set up above, with its tracked change now committed.
    const dir = workspaceDir(STORAGE_KEY);
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: dir,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Ada',
          GIT_AUTHOR_EMAIL: 'ada@x',
          GIT_COMMITTER_NAME: 'Ada',
          GIT_COMMITTER_EMAIL: 'ada@x',
        },
        stdio: 'pipe',
      })
        .toString()
        .trim();
    // git-diff's test handed the checkout to the caller's uid where the
    // worker runs as root; git then refuses the test's own commands as
    // another user's repository unless told the directory is safe.
    git('-c', `safe.directory=${dir}`, 'add', 'tracked.txt');
    git(
      '-c',
      `safe.directory=${dir}`,
      'commit',
      '-q',
      '-m',
      'change two lines',
      '-m',
      'Because the old ones no longer matched the fixture.'
    );
    const sha = git('-c', `safe.directory=${dir}`, 'rev-parse', 'HEAD');
    const identity = identityFor(TARGET);
    if (identity) {
      execFileSync('chown', ['-R', `${identity.uid}:${identity.gid}`, dir], { stdio: 'pipe' });
    }
    const result = await post(enabledBase, 'workspaces/git-show', {
      ...TARGET,
      id: 'ws-1',
      commit: sha.slice(0, 7),
      context: 1,
    });
    expect(result.status).toBe(200);
    expect(result.json.branch).toBe('main');
    expect(result.json.commit).toEqual(
      expect.objectContaining({
        sha,
        shortSha: sha.slice(0, 7),
        subject: 'change two lines',
        body: 'Because the old ones no longer matched the fixture.',
        author: 'Ada',
      })
    );
    expect(result.json.commit.parents).toHaveLength(1);
    expect(result.json.pushed).toBe(false);
    expect(result.json.inHead).toBe(true);
    expect(result.json.files).toEqual([
      { path: 'tracked.txt', added: 2, deleted: 1, status: 'modified' },
    ]);
    expect(result.json.diff).toContain('+++ b/tracked.txt');
    expect(result.json.diff).toContain('-two');
    const stat = await post(enabledBase, 'workspaces/git-show', {
      ...TARGET,
      id: 'ws-1',
      commit: sha,
      statOnly: true,
    });
    expect(stat.json.diff).toBe('');
    expect(stat.json.files).toHaveLength(1);
    expect(
      (await post(enabledBase, 'workspaces/git-show', { ...TARGET, id: 'ws-1', commit: 'HEAD' }))
        .status
    ).toBe(400);
    expect(
      (await post(enabledBase, 'workspaces/git-show', { ...TARGET, id: 'ws-1', commit: 'abcdef0' }))
        .status
    ).toBe(404);
  });
});

describe('git-discard', () => {
  it('resets tracked changes and removes untracked files', async () => {
    // Reuses the repository git-diff/git-show set up above: branch main,
    // HEAD at "change two lines", a clean working tree.
    const dir = workspaceDir(STORAGE_KEY);
    const identity = identityFor(TARGET);
    await writeFile(join(dir, 'tracked.txt'), 'one\n2\nthree\nfour\nFIVE\n');
    await writeFile(join(dir, 'scratch-untracked.txt'), 'oops\n');
    if (identity) {
      execFileSync('chown', ['-R', `${identity.uid}:${identity.gid}`, dir], { stdio: 'pipe' });
    }
    const before = await post(enabledBase, 'workspaces/git-status', { ...TARGET, id: 'ws-1' });
    expect(before.json.status).toContain('tracked.txt');
    expect(before.json.status).toContain('scratch-untracked.txt');

    const discarded = await post(enabledBase, 'workspaces/git-discard', {
      ...TARGET,
      id: 'ws-1',
    });
    expect(discarded.status).toBe(200);
    expect(discarded.json.branch).toBe('main');

    const after = await post(enabledBase, 'workspaces/git-status', { ...TARGET, id: 'ws-1' });
    expect(after.json.status).not.toContain('tracked.txt');
    expect(after.json.status).not.toContain('scratch-untracked.txt');
    const read = await post(enabledBase, 'workspaces/read', {
      ...TARGET,
      id: 'ws-1',
      path: 'tracked.txt',
    });
    expect(read.json.text).toBe('one\n2\nthree\nfour\n');
    await expect(readFile(join(dir, 'scratch-untracked.txt'), 'utf8')).rejects.toThrow();
  });
});

describe('ls', () => {
  it('marks entries the checkout ignores, without leaving them out', async () => {
    // Reuses the repository set up above: branch main, a clean working
    // tree at "change two lines".
    const dir = workspaceDir(STORAGE_KEY);
    const identity = identityFor(TARGET);
    await writeFile(join(dir, '.gitignore'), 'ignored-file.txt\nignored-dir/\n');
    await writeFile(join(dir, 'ignored-file.txt'), 'shh\n');
    await mkdir(join(dir, 'ignored-dir'), { recursive: true });
    await writeFile(join(dir, 'ignored-dir', 'inside.txt'), 'shh\n');
    if (identity) {
      execFileSync('chown', ['-R', `${identity.uid}:${identity.gid}`, dir], { stdio: 'pipe' });
    }
    try {
      const result = await post(enabledBase, 'workspaces/ls', { ...TARGET, id: 'ws-1' });
      expect(result.status).toBe(200);
      const byPath = new Map<string, { ignored?: boolean }>(
        result.json.entries.map((entry: { path: string; ignored?: boolean }) => [entry.path, entry])
      );
      expect(byPath.get('ignored-file.txt')?.ignored).toBe(true);
      expect(byPath.get('ignored-dir')?.ignored).toBe(true);
      expect(byPath.get('tracked.txt')?.ignored).toBe(false);
      expect(byPath.get('.gitignore')?.ignored).toBe(false);
    } finally {
      await rm(join(dir, '.gitignore'), { force: true });
      await rm(join(dir, 'ignored-file.txt'), { force: true });
      await rm(join(dir, 'ignored-dir'), { recursive: true, force: true });
    }
  });
});

describe('uploading', () => {
  async function upload(query: Record<string, string>, body: Uint8Array<ArrayBuffer>) {
    const response = await fetch(
      `${enabledBase}/v1/workspaces/upload?${new URLSearchParams(query).toString()}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
        body,
      }
    );
    return { status: response.status, json: await response.json() };
  }

  it('writes the body as bytes at the path, under the checkout only', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a, 0xff]);
    const sent = await upload({ ...TARGET, id: 'ws-1', path: 'assets/logo.png' }, bytes);
    expect(sent.status).toBe(200);
    expect(sent.json).toEqual({ path: 'assets/logo.png', created: true, sizeBytes: 7 });
    expect(
      new Uint8Array(await readFile(join(workspaceDir(STORAGE_KEY), 'assets', 'logo.png')))
    ).toEqual(bytes);
    expect(
      (await upload({ ...TARGET, id: 'ws-1', path: '.git/hooks/pre-commit' }, bytes)).status
    ).toBe(400);
    expect((await upload({ ...TARGET, id: 'ws-1', path: '../escape.png' }, bytes)).status).toBe(
      400
    );
    expect(
      (await upload({ ...TARGET, id: 'ws-1', path: 'empty.bin' }, new Uint8Array())).status
    ).toBe(400);
    expect((await upload({ ...TARGET, id: 'ws-9', path: 'x.bin' }, bytes)).status).toBe(404);
  });
});

describe('uploading in pieces', () => {
  async function part(query: Record<string, string>, body: Uint8Array<ArrayBuffer>) {
    const response = await fetch(
      `${enabledBase}/v1/workspaces/upload-part?${new URLSearchParams(query).toString()}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/octet-stream' },
        body,
      }
    );
    return { status: response.status, json: await response.json() };
  }
  const verb = async (name: string, body: Record<string, unknown>) => {
    const response = await fetch(`${enabledBase}/v1/workspaces/${name}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...TARGET, id: 'ws-1', ...body }),
    });
    return { status: response.status, json: await response.json() };
  };
  const content = new Uint8Array(Array.from({ length: 3000 }, (_, index) => index % 251));
  const at = (path: string, offset: number) => ({
    ...TARGET,
    id: 'ws-1',
    path,
    offset: String(offset),
    total: String(content.byteLength),
  });
  const inCheckout = (path: string) => join(workspaceDir(STORAGE_KEY), path);

  it('gathers the pieces beside the checkout and moves the file in when the last one lands', async () => {
    const first = await part(at('data/big.bin', 0), content.slice(0, 1000));
    expect(first).toEqual({ status: 200, json: { done: false, offset: 1000 } });
    // Nothing shows in the checkout until the file is whole.
    await expect(readFile(inCheckout('data/big.bin'))).rejects.toThrow();
    expect((await verb('upload-status', { path: 'data/big.bin' })).json).toEqual({ offset: 1000 });
    const second = await part(at('data/big.bin', 1000), content.slice(1000, 2500));
    expect(second.json).toEqual({ done: false, offset: 2500 });
    const last = await part(at('data/big.bin', 2500), content.slice(2500));
    expect(last.json).toEqual({
      done: true,
      offset: 3000,
      path: 'data/big.bin',
      created: true,
      sizeBytes: 3000,
    });
    expect(new Uint8Array(await readFile(inCheckout('data/big.bin')))).toEqual(content);
    expect((await verb('upload-status', { path: 'data/big.bin' })).json).toEqual({ offset: 0 });
  });

  it('answers a piece that starts in the wrong place with where the upload really is', async () => {
    await part(at('data/resume.bin', 0), content.slice(0, 700));
    const skipped = await part(at('data/resume.bin', 900), content.slice(900, 1200));
    expect(skipped.status).toBe(409);
    expect(skipped.json.offset).toBe(700);
    // Carrying on from there finishes the same file.
    const rest = await part(at('data/resume.bin', 700), content.slice(700));
    expect(rest.json.done).toBe(true);
    expect(new Uint8Array(await readFile(inCheckout('data/resume.bin')))).toEqual(content);
  });

  it('starts over from offset 0, and replaces a file that was there', async () => {
    await part(at('data/again.bin', 0), content.slice(0, 2000));
    await part(at('data/again.bin', 0), content.slice(0, 100));
    expect((await verb('upload-status', { path: 'data/again.bin' })).json).toEqual({ offset: 100 });
    const rest = await part(at('data/again.bin', 100), content.slice(100));
    expect(rest.json).toMatchObject({ done: true, created: true });
    const again = await part(at('data/again.bin', 0), content);
    expect(again.json).toMatchObject({ done: true, created: false });
  });

  it('refuses a piece that runs past the file, a path outside the checkout, and a file over the limit', async () => {
    const long = await part({ ...at('data/long.bin', 0), total: '10' }, content.slice(0, 11));
    expect(long.status).toBe(413);
    expect((await verb('upload-status', { path: 'data/long.bin' })).json).toEqual({ offset: 0 });
    expect((await part(at('../escape.bin', 0), content)).status).toBe(400);
    expect((await part(at('.git/config', 0), content)).status).toBe(400);
    expect((await part({ ...at('x.bin', 0), offset: '5000' }, content)).status).toBe(400);
    expect((await part({ ...at('x.bin', 0), id: 'ws-9' }, content)).status).toBe(404);
    const huge = await part({ ...at('x.bin', 0), total: String(2 ** 50) }, content);
    expect(huge.status).toBe(413);
    expect(huge.json.error.type).toBe('quota_exceeded');
  });

  it('drops what has arrived when the upload is cancelled', async () => {
    await part(at('data/cancel.bin', 0), content.slice(0, 500));
    expect((await verb('upload-cancel', { path: 'data/cancel.bin' })).json).toEqual({ ok: true });
    expect((await verb('upload-status', { path: 'data/cancel.bin' })).json).toEqual({ offset: 0 });
  });
});

describe('downloading', () => {
  // Its own files: the git tests above commit, clean and discard in this
  // checkout, so what beforeAll wrote at the top is not relied on here.
  beforeAll(async () => {
    const dir = workspaceDir(STORAGE_KEY);
    await mkdir(join(dir, 'pack', 'sub'), { recursive: true });
    await writeFile(join(dir, 'pack', 'one.txt'), 'one\n');
    await writeFile(join(dir, 'pack', 'sub', 'two.txt'), 'two\n');
    await mkdir(join(dir, 'node_modules', 'left-pad'), { recursive: true });
    await writeFile(join(dir, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;\n');
    // A .git (the git tests' real one, or a stand-in) with something in it.
    await mkdir(join(dir, '.git'), { recursive: true });
    await writeFile(join(dir, '.git', 'download-marker'), 'x\n');
  });
  async function download(body: unknown): Promise<Response> {
    return fetch(`${enabledBase}/v1/workspaces/download`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  /**
   * The names in a zip, read from its central directory where it is:
   * nothing downloaded is written to disk to be listed.
   */
  function namesIn(zip: Buffer): string[] {
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(end).toBeGreaterThanOrEqual(0);
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    const names: string[] = [];
    for (let entry = 0; entry < count; entry += 1) {
      expect(zip.readUInt32LE(at)).toBe(0x02014b50);
      const name = zip.readUInt16LE(at + 28);
      const extra = zip.readUInt16LE(at + 30);
      const comment = zip.readUInt16LE(at + 32);
      names.push(zip.toString('utf8', at + 46, at + 46 + name));
      at += 46 + name + extra + comment;
    }
    return names.sort();
  }

  it('answers a file as its bytes', async () => {
    const response = await download({ ...TARGET, id: 'ws-1', path: 'pack/one.txt' });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-sandbox-kind')).toBe('file');
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(await response.text()).toBe('one\n');
  });

  it('zips a folder under its name, and the root as its contents, ignored files in and .git out', async () => {
    const folder = await download({ ...TARGET, id: 'ws-1', path: 'pack' });
    expect(folder.status).toBe(200);
    expect(folder.headers.get('x-sandbox-kind')).toBe('dir');
    expect(folder.headers.get('content-type')).toBe('application/zip');
    expect(await namesIn(Buffer.from(await folder.arrayBuffer()))).toEqual([
      'pack/',
      'pack/one.txt',
      'pack/sub/',
      'pack/sub/two.txt',
    ]);

    const whole = await download({ ...TARGET, id: 'ws-1', path: '' });
    expect(whole.status).toBe(200);
    const names = await namesIn(Buffer.from(await whole.arrayBuffer()));
    expect(names).toEqual(
      expect.arrayContaining(['pack/one.txt', 'pack/sub/two.txt', 'node_modules/left-pad/index.js'])
    );
    expect(names.some((name) => name === '.git/' || name.startsWith('.git/'))).toBe(false);
  });

  it('refuses a path outside the checkout and 404s a missing one', async () => {
    const outside = await download({ ...TARGET, id: 'ws-1', path: '../../etc' });
    expect(outside.status).toBe(400);
    const missing = await download({ ...TARGET, id: 'ws-1', path: 'nope' });
    expect(missing.status).toBe(404);
  });
});

describe('env verbs', () => {
  it('sets a variable and lists names only', async () => {
    envStore.hasEnvSecret.mockResolvedValue(false);
    envStore.countEnvSecrets.mockResolvedValue(0);
    envStore.upsertEnvSecret.mockImplementation(async (input: { name: string; sealed: string }) => {
      expect(input.sealed.startsWith('env1.')).toBe(true);
      expect(input.sealed).not.toContain('hunter2');
      return {
        id: 'e2',
        name: input.name,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastUsedAt: null,
      };
    });
    const set = await post(enabledBase, 'env/set', {
      ...TARGET,
      name: 'API_KEY',
      value: 'hunter2',
    });
    expect(set.status).toBe(200);
    expect(JSON.stringify(set.json)).not.toContain('hunter2');
    expect(
      (await post(enabledBase, 'env/set', { ...TARGET, name: 'PATH', value: 'x' })).status
    ).toBe(400);
  });

  it('rejects the clone of anything but a Bitbucket https URL', async () => {
    workspaceStore.countWorkspaces.mockResolvedValue(0);
    const result = await post(enabledBase, 'workspaces/clone', {
      ...TARGET,
      provider: 'atlassian-bitbucket',
      repoFullName: 'acme/demo',
      cloneUrl: 'file:///etc',
      gitProxy: {
        base: 'http://127.0.0.1:8096/git/t/bitbucket.org/',
        insteadOf: 'https://bitbucket.org/',
      },
    });
    expect(result.status).toBe(400);
    expect(workspaceStore.insertWorkspace).not.toHaveBeenCalled();
  });
});

describe('language servers over the wire', () => {
  // Its own server, with the sessions scripted: the fake speaks the
  // protocol over stdio exactly as a real one would.
  const { spawn: spawnChild } =
    jest.requireActual<typeof import('node:child_process')>('node:child_process');
  const { LspSessions } = jest.requireActual<typeof import('./lsp-sessions')>('./lsp-sessions');
  let lspServer: Server;
  let lspBase: string;
  let sessions: InstanceType<typeof LspSessions>;

  beforeAll(async () => {
    sessions = new LspSessions({
      spawnServer: () =>
        spawnChild(
          process.execPath,
          [join(__dirname, 'test-support', 'fake-language-server.mjs')],
          {
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: true,
          }
        ),
    });
    lspServer = createSandboxServer({
      apiKeys: [API_KEY],
      workspaces: true,
      lsp: sessions,
      orgFeatures: async () => ALL_ORG_FEATURES,
    });
    lspBase = await listen(lspServer);
  });

  afterAll(async () => {
    await sessions.closeAll();
    await new Promise((resolve) => lspServer.close(resolve));
  });

  it('says which servers this worker has (none on a bare test box, as a list)', async () => {
    const languages = await post(lspBase, 'workspaces/lsp/languages', TARGET);
    expect(languages.status).toBe(200);
    expect(Array.isArray(languages.json.languages)).toBe(true);
  });

  it('opens a server for a ready checkout, relays messages both ways, scrubs, and closes', async () => {
    // The fake's hover says "token=hunter2"; make that a value of the caller's environment.
    envStore.listSealedEnv.mockResolvedValue([
      { id: 'e2', name: 'API_TOKEN', sealed: sealEnvValue('hunter2', envSecretsKey()!) },
    ]);
    const bad = await post(lspBase, 'workspaces/lsp/open', {
      ...TARGET,
      id: 'ws-1',
      server: 'cobol',
      clientId: 'ed',
    });
    expect(bad.status).toBe(400);
    const noClient = await post(lspBase, 'workspaces/lsp/open', {
      ...TARGET,
      id: 'ws-1',
      server: 'typescript',
    });
    expect(noClient.status).toBe(400);
    const notMine = await post(lspBase, 'workspaces/lsp/open', {
      subject: 'bob',
      id: 'ws-1',
      server: 'typescript',
      clientId: 'ed',
    });
    expect(notMine.status).toBe(404);

    const opened = await post(lspBase, 'workspaces/lsp/open', {
      ...TARGET,
      id: 'ws-1',
      server: 'typescript',
      clientId: 'ed',
    });
    expect(opened.status).toBe(200);
    expect(opened.json.rootUri).toBe(`file://${workspaceDir(STORAGE_KEY)}`);
    expect(opened.json.capabilities.hoverProvider).toBe(true);
    const session: string = opened.json.id;

    // A message naming a file outside the checkout never reaches the server.
    const outside = await post(lspBase, 'workspaces/lsp/send', {
      ...TARGET,
      session,
      message: {
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: { textDocument: { uri: 'file:///etc/passwd' } },
      },
    });
    expect(outside.status).toBe(400);
    expect(outside.json.error.type).toBe('bad_message');
    const lifecycle = await post(lspBase, 'workspaces/lsp/send', {
      ...TARGET,
      session,
      message: { jsonrpc: '2.0', id: 1, method: 'shutdown' },
    });
    expect(lifecycle.status).toBe(400);
    const someoneElse = await post(lspBase, 'workspaces/lsp/send', {
      subject: 'bob',
      session,
      message: { jsonrpc: '2.0', id: 1, method: 'textDocument/hover', params: {} },
    });
    expect(someoneElse.status).toBe(404);

    const uri = `${opened.json.rootUri}/src/config.ts`;
    const sent = await post(lspBase, 'workspaces/lsp/send', {
      ...TARGET,
      session,
      message: {
        jsonrpc: '2.0',
        id: 1,
        method: 'textDocument/hover',
        params: { textDocument: { uri }, position: { line: 0, character: 0 } },
      },
    });
    expect(sent.status).toBe(202);

    // The events stream: what the server said, one message per event, scrubbed.
    const controller = new AbortController();
    const events = await fetch(`${lspBase}/v1/workspaces/lsp/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...TARGET, session }),
      signal: controller.signal,
    });
    expect(events.status).toBe(200);
    expect(events.headers.get('content-type')).toBe('text/event-stream');
    const reader = events.body!.getReader();
    let text = '';
    while (!text.includes('window/showDocument')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += Buffer.from(value).toString('utf8');
    }
    controller.abort();
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)));
    expect(data[0]).toMatchObject({ id: 1 });
    expect(data[0].result.contents.value).toContain('token=••••••');
    expect(text).not.toContain('hunter2');
    expect(data[1]).toMatchObject({ method: 'window/showDocument' });

    const closed = await post(lspBase, 'workspaces/lsp/close', { ...TARGET, session });
    expect(closed.json).toEqual({ closed: true });
    const gone = await post(lspBase, 'workspaces/lsp/send', {
      ...TARGET,
      session,
      message: {
        jsonrpc: '2.0',
        method: 'textDocument/didClose',
        params: { textDocument: { uri } },
      },
    });
    expect(gone.status).toBe(404);
  });
});

describe('a worktree of a base checkout', () => {
  it('is refused on another worktree, a missing base or a bad branch name', async () => {
    workspaceStore.getWorkspace.mockResolvedValueOnce({ ...readyWorkspace(), parentId: 'ws-base' });
    const onWorktree = await post(enabledBase, 'workspaces/worktree', {
      ...TARGET,
      baseId: 'ws-1',
      branch: 'renkei/a',
    });
    expect(onWorktree.status).toBe(404);

    workspaceStore.getWorkspace.mockResolvedValueOnce(undefined);
    const missing = await post(enabledBase, 'workspaces/worktree', {
      ...TARGET,
      baseId: 'nope',
      branch: 'renkei/a',
    });
    expect(missing.status).toBe(404);

    const bad = await post(enabledBase, 'workspaces/worktree', {
      ...TARGET,
      baseId: 'ws-1',
      branch: '--force',
    });
    expect(bad.status).toBe(400);
  });

  it('is not made while the base is still cloning', async () => {
    workspaceStore.getWorkspace.mockResolvedValueOnce({ ...readyWorkspace(), status: 'cloning' });
    const result = await post(enabledBase, 'workspaces/worktree', {
      ...TARGET,
      baseId: 'ws-1',
      branch: 'renkei/a',
    });
    expect(result.status).toBe(409);
    expect(result.json.error.type).toBe('not_ready');
  });

  it('marks a ready base whose files are gone failed, so it is cloned again and not asked over and over', async () => {
    workspaceStore.getWorkspace.mockResolvedValueOnce({
      ...readyWorkspace(),
      id: 'ws-gone',
      storageKey: 'tenant-1/hash/ws-gone',
    });
    workspaceStore.setWorkspaceStatus.mockResolvedValue(undefined);
    const result = await post(enabledBase, 'workspaces/worktree', {
      ...TARGET,
      baseId: 'ws-gone',
      branch: 'renkei/a',
    });
    expect(result.status).toBe(409);
    expect(result.json.error.type).toBe('not_ready');
    // The words the web app reads to clone the base again (lib/code/checkout.ts).
    expect(result.json.error.message).toBe('The base checkout is not ready.');
    expect(workspaceStore.setWorkspaceStatus).toHaveBeenCalledWith('ws-gone', 'failed', {
      error: expect.stringContaining('no longer on the worker'),
    });
  });
});

describe('notebook kernels over the wire', () => {
  // Its own server, with the kernel scripted: a host that speaks the
  // protocol from a line of node, echoing the cell and an environment value.
  const { spawn: spawnChild } =
    jest.requireActual<typeof import('node:child_process')>('node:child_process');
  const { KernelSessions } =
    jest.requireActual<typeof import('./kernel-sessions')>('./kernel-sessions');
  const HOST = `
    console.log(JSON.stringify({ ready: true, engine: 'builtin', python: '3.11.2' }));
    let count = 0;
    require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, code } = JSON.parse(line);
      count += 1;
      // A cell written "slow:<ms>" takes that long to answer.
      const wait = /^slow:([0-9]+)$/.exec(code);
      setTimeout(() => console.log(JSON.stringify({ id, execution_count: count, ok: true, outputs: [
        { output_type: 'stream', name: 'stdout', text: code + ' token=' + process.env.API_TOKEN },
        { output_type: 'execute_result', data: { 'text/plain': ['again ', process.env.API_TOKEN] } },
      ] })), wait ? Number(wait[1]) : 0);
    });`;
  let kernelServer: Server;
  let kernelBase: string;
  let kernels: InstanceType<typeof KernelSessions>;

  beforeAll(async () => {
    kernels = new KernelSessions({
      spawnKernel: (input) =>
        spawnChild(process.execPath, ['-e', HOST], {
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: true,
          env: { ...process.env, ...input.env },
        }),
    });
    kernelServer = createSandboxServer({
      apiKeys: [API_KEY],
      workspaces: true,
      kernels,
      orgFeatures: async () => ALL_ORG_FEATURES,
    });
    kernelBase = await listen(kernelServer);
  });

  afterAll(async () => {
    kernels.closeAll();
    await new Promise((resolve) => kernelServer.close(resolve));
  });

  const NOTEBOOK = { ...TARGET, id: 'ws-1', path: 'notebooks/revenue.ipynb' };

  it('runs a cell in the notebook’s kernel with the caller’s variables, scrubbed on the way back', async () => {
    envStore.listSealedEnv.mockResolvedValue([
      { id: 'e2', name: 'API_TOKEN', sealed: sealEnvValue('hunter2', envSecretsKey()!) },
    ]);
    const none = await post(kernelBase, 'workspaces/kernel/status', NOTEBOOK);
    expect(none.json).toEqual({ running: false, kernel: null });

    const first = await post(kernelBase, 'workspaces/kernel/execute', {
      ...NOTEBOOK,
      code: 'x = 1',
    });
    expect(first.status).toBe(200);
    // The answer names the instance that holds the kernel, so the page can
    // tell a kernel lost where it was from one started somewhere else.
    expect(typeof first.json.kernel.instance).toBe('string');
    expect(first.json.kernel.instance.length).toBeGreaterThan(0);
    expect(first.json).toMatchObject({
      kernel: { engine: 'builtin', python: '3.11.2' },
      started: true,
      executionCount: 1,
      succeeded: true,
      timedOut: false,
    });
    // The kernel had the value; nothing that comes back shows it, in any shape.
    expect(JSON.stringify(first.json)).not.toContain('hunter2');
    expect(first.json.outputs[0].text).toBe('x = 1 token=••••••');
    expect(first.json.outputs[1].data['text/plain']).toEqual(['again ', '••••••']);

    const second = await post(kernelBase, 'workspaces/kernel/execute', { ...NOTEBOOK, code: 'x' });
    expect(second.json).toMatchObject({ started: false, executionCount: 2 });
    expect((await post(kernelBase, 'workspaces/kernel/status', NOTEBOOK)).json.running).toBe(true);

    expect((await post(kernelBase, 'workspaces/kernel/interrupt', NOTEBOOK)).json).toEqual({
      interrupted: true,
    });
    expect((await post(kernelBase, 'workspaces/kernel/close', NOTEBOOK)).json).toEqual({
      closed: true,
    });
    expect((await post(kernelBase, 'workspaces/kernel/close', NOTEBOOK)).json).toEqual({
      closed: false,
    });
  });

  it('a cell whose caller gives up waiting runs on, and the worker is none the worse for it', async () => {
    envStore.listSealedEnv.mockResolvedValue([]);
    const escaped: unknown[] = [];
    const caught = (error: unknown) => escaped.push(error);
    const execute = kernels.execute.bind(kernels);
    const executing = jest.spyOn(kernels, 'execute');
    process.on('uncaughtException', caught);
    process.on('unhandledRejection', caught);
    try {
      const controller = new AbortController();
      // The caller walks away once the worker is running the cell, which the
      // scripted host holds for 400ms of its own clock.
      const running = new Promise<void>((resolve) => {
        executing.mockImplementationOnce((...args) => {
          resolve();
          return execute(...args);
        });
      });
      const gone = fetch(`${kernelBase}/v1/workspaces/kernel/execute`, {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ...NOTEBOOK, code: 'slow:400' }),
        signal: controller.signal,
      }).catch(() => null);
      await running;
      controller.abort();
      await gone;
      // The next cell waits its turn behind the slow one, so by its answer the
      // slow cell has finished with nobody to tell. The kernel is still
      // there, and so is what it ran.
      const next = await post(kernelBase, 'workspaces/kernel/execute', { ...NOTEBOOK, code: 'x' });
      expect(escaped).toEqual([]);
      expect(next.status).toBe(200);
      expect(next.json).toMatchObject({ started: false, succeeded: true });
    } finally {
      executing.mockRestore();
      process.off('uncaughtException', caught);
      process.off('unhandledRejection', caught);
      await post(kernelBase, 'workspaces/kernel/close', NOTEBOOK);
    }
  });

  it('refuses what is not a notebook of the caller’s checkout, or has no code', async () => {
    for (const path of [undefined, 'scripts/run.py', '../other/n.ipynb']) {
      const refused = await post(kernelBase, 'workspaces/kernel/execute', {
        ...NOTEBOOK,
        path,
        code: '1',
      });
      expect(refused.status).toBe(400);
    }
    expect((await post(kernelBase, 'workspaces/kernel/execute', NOTEBOOK)).status).toBe(400);
    const notMine = await post(kernelBase, 'workspaces/kernel/execute', {
      ...NOTEBOOK,
      subject: 'mallory',
      code: '1',
    });
    expect(notMine.status).toBe(404);
    expect(kernels.count()).toBe(0);
  });
});

describe('watching a checkout', () => {
  const watch = (body: unknown, signal?: AbortSignal) =>
    fetch(`${enabledBase}/v1/workspaces/watch`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

  it('streams what changes, with a secret’s value masked out of a path', async () => {
    const dir = workspaceDir(STORAGE_KEY);
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const controller = new AbortController();
    const response = await watch({ ...TARGET, id: 'ws-1' }, controller.signal);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.getReader();
    let text = '';
    const read = async (what: string) => {
      while (!text.includes(what)) {
        text += Buffer.from((await reader.read()).value ?? []).toString('utf8');
      }
    };
    await read('"ready"');
    await writeFile(join(dir, 'tok-abc123.txt'), 'x');
    await read('"changed"');
    controller.abort();
    expect(text).toContain('"added":["');
    expect(text).not.toContain('tok-abc123');
    await rm(join(dir, 'tok-abc123.txt'));
    await rm(join(dir, '.git'), { recursive: true });
  });

  it('another caller’s checkout is none at all', async () => {
    expect((await watch({ subject: 'mallory', id: 'ws-1' })).status).toBe(404);
  });
});

describe('a notebook kernel that cannot be started', () => {
  const { spawn: spawnChild } =
    jest.requireActual<typeof import('node:child_process')>('node:child_process');
  const { KernelSessions } =
    jest.requireActual<typeof import('./kernel-sessions')>('./kernel-sessions');
  let server: Server;
  let base: string;
  let kernels: InstanceType<typeof KernelSessions>;

  beforeAll(async () => {
    kernels = new KernelSessions({
      spawnKernel: () =>
        spawnChild(
          process.execPath,
          ['-e', `console.log('{"ready": false, "error": "no-python"}')`],
          {
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: true,
          }
        ),
    });
    server = createSandboxServer({
      apiKeys: [API_KEY],
      workspaces: true,
      kernels,
      orgFeatures: async () => ALL_ORG_FEATURES,
    });
    base = await listen(server);
  });

  afterAll(async () => {
    kernels.closeAll();
    await new Promise((resolve) => server.close(resolve));
  });

  it('says so in the body: the answer had already begun, to keep a long cell’s call alive', async () => {
    envStore.listSealedEnv.mockResolvedValue([]);
    const refused = await post(base, 'workspaces/kernel/execute', {
      ...TARGET,
      id: 'ws-1',
      path: 'notebooks/revenue.ipynb',
      code: '1',
    });
    expect(refused.status).toBe(200);
    expect(refused.json).toEqual({
      error: {
        type: 'no_python',
        status: 422,
        message: 'There is no Python in the sandbox to run the notebook with.',
      },
    });
  });

  it('an exception while running a cell is told as a failure, never by its own text', async () => {
    envStore.listSealedEnv.mockResolvedValue([]);
    const thrown = jest
      .spyOn(kernels, 'execute')
      .mockRejectedValueOnce(new Error('ENOENT: /workspaces/secret-path/home/.renkei'));
    const failed = await post(base, 'workspaces/kernel/execute', {
      ...TARGET,
      id: 'ws-1',
      path: 'notebooks/revenue.ipynb',
      code: '1',
    });
    thrown.mockRestore();
    expect(failed.status).toBe(200);
    expect(failed.json).toEqual({
      error: {
        type: 'internal',
        status: 500,
        message: 'The cell could not be run: the sandbox hit an internal error.',
      },
    });
    expect(JSON.stringify(failed.json)).not.toContain('secret-path');
  });

  it('what is wrong with the request itself is still refused outright', async () => {
    const refused = await post(base, 'workspaces/kernel/execute', {
      ...TARGET,
      id: 'ws-1',
      path: 'run.py',
      code: '1',
    });
    expect(refused.status).toBe(400);
  });
});
