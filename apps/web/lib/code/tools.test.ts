/**
 * The code_* tools against a scripted worker client: every verb reaches
 * the worker under the SPACE's target with the bound checkout (no
 * argument names a workspace), reads are marked read-only, a run's
 * answer carries the verdict and both streams (an error result on a
 * non-zero exit), a push spends the chatting person's own credential and
 * never echoes it, and a worker refusal becomes a clean error.
 */

jest.mock('@renkei/sandbox-client', () => ({
  clientFailure: jest.fn((error: { kind: string; type?: string; message?: string }) => ({
    status: 400,
    message: error.message ?? `failed: ${error.type ?? error.kind}`,
  })),
  sbEnvList: jest.fn(),
  sbServiceList: jest.fn(),
  sbServiceLogs: jest.fn(),
  sbServiceStart: jest.fn(),
  sbServiceStop: jest.fn(),
  sbServicesTail: jest.fn(),
  sbWorkspaceEdit: jest.fn(),
  sbWorkspaceExec: jest.fn(),
  sbWorkspaceFind: jest.fn(),
  sbWorkspaceGitCommit: jest.fn(),
  sbWorkspaceGitDiff: jest.fn(),
  sbWorkspaceGitPull: jest.fn(),
  sbWorkspaceGitPush: jest.fn(),
  sbWorkspaceGitStatus: jest.fn(),
  sbWorkspaceGet: jest.fn(),
  sbWorkspaceWorktree: jest.fn(),
  sbWorkspaceDelete: jest.fn(),
  sbWorkspaceGrep: jest.fn(),
  sbWorkspaceLs: jest.fn(),
  sbWorkspaceMove: jest.fn(),
  sbWorkspaceRead: jest.fn(),
  sbWorkspaceRemove: jest.fn(),
  sbWorkspaceWrite: jest.fn(),
  sbWorkspaceGitLog: jest.fn(),
  sbWorkspaceGitFetch: jest.fn(),
  sbWorkspaceGitBranch: jest.fn(),
  sbWorkspaceGitRebase: jest.fn(),
  sbWorkspaceGitMerge: jest.fn(),
  sbWorkspaceGitReset: jest.fn(),
  sbWorkspaceGitStash: jest.fn(),
  sbWorkspaceGitClean: jest.fn(),
  sbWorkspaceGitSparseCheckout: jest.fn(),
  sbPreviewList: jest.fn(),
  sbPreviewLogs: jest.fn(),
  sbPreviewStart: jest.fn(),
  sbPreviewStop: jest.fn(),
}));

jest.mock('@/lib/sandbox/workspace-git', () => ({
  resolveWorkspaceGitAccess: jest.fn(),
  commitAuthorFor: (username: string, email?: string) => ({
    name: username,
    email: email ?? 'x@y',
  }),
}));

jest.mock('./repo-host', () => ({ hostAdapterFor: jest.fn() }));
jest.mock('./branch-cleanup', () => ({
  ...jest.requireActual('./branch-cleanup'),
  deleteRemoteBranch: jest.fn(),
}));
jest.mock('@/lib/chat/spaces', () => ({ getSpaceRow: jest.fn() }));
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import {
  EXEC_TOOL_TIMEOUT_MS,
  MAX_CHECKOUT_RECOVERIES_PER_TURN,
  SERVICE_START_TOOL_TIMEOUT_MS,
  codeTools,
  numberedLines,
  renderRun,
  type CheckoutRecovery,
} from './tools';
import { EXEC_MAX_TIMEOUT_MS } from '@renkei/connector-sandbox';
import { WITHHELD_FROM_SUBAGENTS } from './delegate';
import type { LocalToolContext } from '@/lib/chat/local-tools';
import { resourceCipher } from '@/lib/chat/content-crypto';

/** A chat key for the fixtures: the ciphers under test only care that one is there. */
const testCipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

const client = jest.requireMock<Record<string, jest.Mock>>('@renkei/sandbox-client');
const git = jest.requireMock<Record<string, jest.Mock>>('@/lib/sandbox/workspace-git');

const TARGET = { subject: 'code-space:p1' };
const WS_ID = '11111111-1111-4111-8111-111111111111';
const context: LocalToolContext = {
  subject: 'auth0|alice',
  chatId: 'chat-1',
  cipher: testCipher,
  spaceId: 'p1',
  userEmail: 'alice@example.com',
  readOnly: false,
};

function tools(recover?: (lostWorkspaceId: string) => Promise<CheckoutRecovery>) {
  const list = codeTools({
    target: TARGET,
    workspaceId: WS_ID,
    repoFullName: 'acme/demo',
    repoProvider: 'atlassian-bitbucket',
    origin: 'https://r.example',
    ...(recover ? { recover } : {}),
  });
  return new Map(list.map((tool) => [tool.def.name, tool]));
}

const NEW_WS_ID = '22222222-2222-4222-8222-222222222222';
const checkoutGone = {
  ok: false,
  err: {
    kind: 'op',
    type: 'not_ready',
    message: 'That workspace’s checkout is gone from the worker’s disk.',
    status: 409,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
  // A clean working tree unless a test says otherwise.
  client.sbWorkspaceGitDiff.mockResolvedValue({
    ok: true,
    val: { branch: 'main', diff: '', files: [], truncated: false },
  });
});

describe('the set', () => {
  it('names every verb and marks the reads', () => {
    const set = tools();
    expect([...set.keys()].sort()).toEqual([
      'code_add_chat_file',
      'code_ci_block_draft',
      'code_ci_blocks',
      'code_clone',
      'code_delegate',
      'code_delete_file',
      'code_edit_file',
      'code_env_names',
      'code_find',
      'code_git_branch',
      'code_git_clean',
      'code_git_cleanup_branch',
      'code_git_commit',
      'code_git_fetch',
      'code_git_log',
      'code_git_merge',
      'code_git_pull',
      'code_git_push',
      'code_git_rebase',
      'code_git_reset',
      'code_git_sparse_checkout',
      'code_git_stash',
      'code_git_status',
      'code_grep',
      'code_ls',
      'code_move_file',
      'code_pipeline_propose',
      'code_pipeline_request_secrets',
      'code_pipeline_set_variables',
      'code_pipeline_variables',
      'code_pipeline_write',
      'code_pr_merge',
      'code_pr_status',
      'code_pr_subscribe',
      'code_pr_unsubscribe',
      'code_preview_logs',
      'code_preview_start',
      'code_preview_stop',
      'code_previews',
      'code_read_file',
      'code_run',
      'code_write_file',
    ]);
    expect(set.get('code_grep')!.readOnly).toBe(true);
    expect(set.get('code_git_log')!.readOnly).toBe(true);
    expect(set.get('code_previews')!.readOnly).toBe(true);
    expect(set.get('code_git_rebase')!.readOnly).toBeUndefined();
    expect(set.get('code_env_names')!.readOnly).toBe(true);
    expect(set.get('code_pipeline_variables')!.readOnly).toBe(true);
    expect(set.get('code_pipeline_set_variables')!.readOnly).toBeUndefined();
    expect(set.get('code_run')!.readOnly).toBeUndefined();
    expect(set.get('code_edit_file')!.readOnly).toBeUndefined();
    expect(set.get('code_delete_file')!.readOnly).toBeUndefined();
    expect(set.get('code_move_file')!.readOnly).toBeUndefined();
  });

  it('has the Salesforce tools only for someone with a Salesforce Admin connection, and never for a helper bot', () => {
    expect([...tools().keys()].filter((name) => name.includes('salesforce'))).toEqual([]);
    const connected = codeTools({
      target: TARGET,
      workspaceId: WS_ID,
      repoFullName: 'acme/demo',
      repoProvider: 'atlassian-bitbucket',
      origin: 'https://r.example',
      salesforce: true,
    }).map((tool) => tool.def.name);
    expect(connected).toEqual(
      expect.arrayContaining(['code_salesforce_pull', 'code_salesforce_setup_pipeline'])
    );
    expect(WITHHELD_FROM_SUBAGENTS.has('code_salesforce_pull')).toBe(true);
    expect(WITHHELD_FROM_SUBAGENTS.has('code_salesforce_setup_pipeline')).toBe(true);
  });
});

describe('deleting and moving', () => {
  it('removes a path in the bound checkout and reports what the tree now has changed', async () => {
    client.sbWorkspaceRemove.mockResolvedValue({
      ok: true,
      val: { path: 'src/old.ts', deleted: true },
    });
    client.sbWorkspaceGitDiff.mockResolvedValue({
      ok: true,
      val: {
        branch: 'main',
        diff: '',
        files: [{ path: 'src/old.ts', added: 0, deleted: 12, status: 'deleted' }],
        truncated: false,
      },
    });
    const result = await tools().get('code_delete_file')!.execute({ path: 'src/old.ts' }, context);
    expect(client.sbWorkspaceRemove).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      path: 'src/old.ts',
    });
    expect(result.isError).toBe(false);
    expect(result.content[0]!.text).toBe(
      'Deleted src/old.ts.\n--- working tree (uncommitted changes) ---\n  +0 −12 src/old.ts'
    );
  });

  it('moves a path and turns the worker’s refusal into a clean error', async () => {
    client.sbWorkspaceMove.mockResolvedValue({
      ok: true,
      val: { from: 'src/a.ts', to: 'src/lib/a.ts' },
    });
    const moved = await tools()
      .get('code_move_file')!
      .execute({ from: 'src/a.ts', to: 'src/lib/a.ts' }, context);
    expect(client.sbWorkspaceMove).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      from: 'src/a.ts',
      to: 'src/lib/a.ts',
    });
    expect(moved.content[0]!.text).toBe('Moved src/a.ts to src/lib/a.ts.');

    client.sbWorkspaceMove.mockResolvedValue({
      ok: false,
      err: {
        kind: 'op',
        type: 'move_conflict',
        message: 'src/lib/a.ts already exists.',
        status: 409,
      },
    });
    const refused = await tools()
      .get('code_move_file')!
      .execute({ from: 'src/a.ts', to: 'src/lib/a.ts' }, context);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toBe('src/lib/a.ts already exists.');
  });

  it('refuses both in org read-only mode without reaching the worker', async () => {
    const readOnly = { ...context, readOnly: true };
    const deleted = await tools().get('code_delete_file')!.execute({ path: 'x' }, readOnly);
    const moved = await tools().get('code_move_file')!.execute({ from: 'x', to: 'y' }, readOnly);
    expect(deleted.isError).toBe(true);
    expect(moved.isError).toBe(true);
    expect(client.sbWorkspaceRemove).not.toHaveBeenCalled();
    expect(client.sbWorkspaceMove).not.toHaveBeenCalled();
  });
});

describe('a checkout lost mid-turn', () => {
  it('is brought back once and the call runs again in the new checkout, saying so', async () => {
    client.sbWorkspaceLs.mockResolvedValueOnce(checkoutGone).mockResolvedValueOnce({
      ok: true,
      val: { path: '', entries: [{ path: 'README.md', kind: 'file', sizeBytes: 12 }] },
    });
    const recover = jest.fn(async (): Promise<CheckoutRecovery> => ({
      ok: true,
      workspaceId: NEW_WS_ID,
      seconds: 7,
      how: 'cloned',
    }));
    const set = tools(recover);
    const result = await set.get('code_ls')!.execute({}, context);
    expect(recover).toHaveBeenCalledWith(WS_ID);
    expect(client.sbWorkspaceLs).toHaveBeenNthCalledWith(1, TARGET, { id: WS_ID, path: '' });
    expect(client.sbWorkspaceLs).toHaveBeenNthCalledWith(2, TARGET, { id: NEW_WS_ID, path: '' });
    expect(result.isError).toBe(false);
    expect(result.content[0]!.text).toBe(
      '[The checkout had gone from the sandbox; it was cloned again (7s) and this call ran again in the new one.]\n\nREADME.md (12 B)'
    );
    // Every tool now works in the new checkout, with no further recovery.
    client.sbWorkspaceRead.mockResolvedValue({
      ok: true,
      val: { path: 'a', text: 'x', truncated: false, sizeBytes: 1 },
    });
    await set.get('code_read_file')!.execute({ path: 'a' }, context);
    expect(client.sbWorkspaceRead).toHaveBeenCalledWith(
      TARGET,
      expect.objectContaining({ id: NEW_WS_ID })
    );
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('shares one recovery between reads that hit the wall together', async () => {
    client.sbWorkspaceLs
      .mockResolvedValueOnce(checkoutGone)
      .mockResolvedValue({ ok: true, val: { path: '', entries: [] } });
    client.sbWorkspaceGrep
      .mockResolvedValueOnce(checkoutGone)
      .mockResolvedValue({ ok: true, val: { matches: [], truncated: false } });
    let release: (value: CheckoutRecovery) => void = () => {};
    const recover = jest.fn(() => new Promise<CheckoutRecovery>((resolve) => (release = resolve)));
    const set = tools(recover);
    const both = Promise.all([
      set.get('code_ls')!.execute({}, context),
      set.get('code_grep')!.execute({ pattern: 'x' }, context),
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    release({ ok: true, workspaceId: NEW_WS_ID, seconds: 3, how: 'adopted' });
    const [ls, grep] = await both;
    expect(recover).toHaveBeenCalledTimes(1);
    expect(ls.isError).toBe(false);
    expect(grep.isError).toBe(false);
    expect(grep.content[0]!.text).toMatch(
      /^\[The checkout had been replaced by a newer clone \(3s\)/
    );
  });

  it('answers the worker’s error, with why, when the checkout cannot come back', async () => {
    client.sbWorkspaceLs.mockResolvedValue(checkoutGone);
    const recover = jest.fn(async (): Promise<CheckoutRecovery> => ({
      ok: false,
      message: 'Bitbucket is not connected.',
    }));
    const result = await tools(recover).get('code_ls')!.execute({}, context);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe(
      'That workspace’s checkout is gone from the worker’s disk. Cloning it again did not work: Bitbucket is not connected.'
    );
  });

  it('stops trying past the per-turn limit and tells the model to stop', async () => {
    client.sbWorkspaceLs.mockResolvedValue(checkoutGone);
    const recover = jest.fn(async (): Promise<CheckoutRecovery> => ({
      ok: true,
      workspaceId: NEW_WS_ID,
      seconds: 1,
      how: 'cloned',
    }));
    const set = tools(recover);
    for (let attempt = 0; attempt < MAX_CHECKOUT_RECOVERIES_PER_TURN; attempt += 1) {
      const result = await set.get('code_ls')!.execute({}, context);
      // Recovered, but the retried call found it gone again.
      expect(result.isError).toBe(true);
    }
    expect(recover).toHaveBeenCalledTimes(MAX_CHECKOUT_RECOVERIES_PER_TURN);
    const refused = await set.get('code_run')!.execute({ command: 'true' }, context);
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toMatch(
      /lost 2 times in this turn .* Stop and tell the person/
    );
    expect(client.sbWorkspaceExec).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledTimes(MAX_CHECKOUT_RECOVERIES_PER_TURN);
  });

  it('code_clone is a probe: present means nothing to do, gone means the wrapper brings it back', async () => {
    client.sbWorkspaceLs.mockResolvedValueOnce({
      ok: true,
      val: { path: '', entries: [{ path: 'README.md', kind: 'file', sizeBytes: 1 }] },
    });
    const recover = jest.fn(async (): Promise<CheckoutRecovery> => ({
      ok: true,
      workspaceId: NEW_WS_ID,
      seconds: 4,
      how: 'cloned',
    }));
    const set = tools(recover);
    const present = await set.get('code_clone')!.execute({}, context);
    expect(present.isError).toBe(false);
    expect(present.content[0]!.text).toMatch(/usable \(1 entries at its root\); nothing to clone/);
    expect(recover).not.toHaveBeenCalled();

    client.sbWorkspaceLs
      .mockResolvedValueOnce(checkoutGone)
      .mockResolvedValueOnce({ ok: true, val: { path: '', entries: [] } });
    const gone = await set.get('code_clone')!.execute({}, context);
    expect(recover).toHaveBeenCalledTimes(1);
    expect(gone.isError).toBe(false);
    expect(gone.content[0]!.text).toMatch(
      /^\[The checkout had gone from the sandbox; it was cloned again \(4s\)/
    );
  });

  it('leaves a missing file alone: only a missing checkout is recovered', async () => {
    client.sbWorkspaceRead.mockResolvedValue({
      ok: false,
      err: { kind: 'op', type: 'not_found', message: 'No such file: nope.ts', status: 404 },
    });
    const recover = jest.fn();
    const result = await tools(recover)
      .get('code_read_file')!
      .execute({ path: 'nope.ts' }, context);
    expect(result.isError).toBe(true);
    expect(recover).not.toHaveBeenCalled();
  });

  it('without a way back, the worker’s error is the answer', async () => {
    client.sbWorkspaceLs.mockResolvedValue(checkoutGone);
    const result = await tools().get('code_ls')!.execute({}, context);
    expect(result.isError).toBe(true);
    expect(client.sbWorkspaceLs).toHaveBeenCalledTimes(1);
  });
});

describe('file changes carry their diff', () => {
  it('appends the file’s fenced diff to a write and counts changes after a run', async () => {
    client.sbWorkspaceWrite.mockResolvedValue({
      ok: true,
      val: { path: 'src/a.ts', created: false, sizeBytes: 20 },
    });
    client.sbWorkspaceGitDiff.mockResolvedValue({
      ok: true,
      val: {
        branch: 'main',
        diff: 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n',
        files: [{ path: 'src/a.ts', added: 1, deleted: 1, status: 'modified' }],
        truncated: false,
      },
    });
    const written = await tools()
      .get('code_write_file')!
      .execute({ path: 'src/a.ts', content: 'y\n' }, context);
    expect(client.sbWorkspaceGitDiff).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      paths: ['src/a.ts'],
    });
    expect(written.content[0]!.text).toBe(
      'Replaced src/a.ts (20 B).\n\n```diff\ndiff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-x\n+y\n\n```'
    );
    client.sbWorkspaceExec.mockResolvedValue({
      ok: true,
      val: {
        exitCode: 0,
        signal: null,
        stdout: 'ok\n',
        stderr: '',
        timedOut: false,
        truncated: false,
        durationMs: 100,
        timeoutMs: 120_000,
        sizeBytes: 10,
        unreadableEnv: [],
      },
    });
    const ran = await tools().get('code_run')!.execute({ command: 'make' }, context);
    expect(client.sbWorkspaceGitDiff).toHaveBeenLastCalledWith(TARGET, {
      id: WS_ID,
      statOnly: true,
    });
    expect(ran.content[0]!.text).toContain(
      '--- working tree (uncommitted changes) ---\n  +1 −1 src/a.ts'
    );
  });
});

describe('code_run', () => {
  it('reaches the worker under the space target and answers both streams', async () => {
    client.sbWorkspaceExec.mockResolvedValue({
      ok: true,
      val: {
        exitCode: 1,
        signal: null,
        stdout: 'ran 3 tests\n',
        stderr: 'FAIL src/a.test.ts\n',
        timedOut: false,
        truncated: false,
        durationMs: 1500,
        timeoutMs: 120_000,
        sizeBytes: 10,
        unreadableEnv: [],
      },
    });
    const result = await tools().get('code_run')!.execute({ command: 'pnpm test' }, context);
    expect(client.sbWorkspaceExec).toHaveBeenCalledWith(
      TARGET,
      {
        id: WS_ID,
        command: 'pnpm test',
      },
      // No turn behind this context, so no signal to pass down.
      {}
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: 'text',
      text: 'exit 1 (1.5s)\n--- stdout ---\nran 3 tests\n--- stderr ---\nFAIL src/a.test.ts',
    });
  });

  it('refuses under read-only mode before any call', async () => {
    const result = await tools()
      .get('code_run')!
      .execute({ command: 'ls' }, { ...context, readOnly: true });
    expect(result.isError).toBe(true);
    expect(client.sbWorkspaceExec).not.toHaveBeenCalled();
  });

  it('waits on a command for as long as the command itself may run', () => {
    // The runner's default local-tool budget is two minutes; a test suite
    // allowed ten by timeoutSeconds must not be abandoned at two.
    const run = tools().get('code_run')!;
    expect(run.timeoutMs).toBe(EXEC_TOOL_TIMEOUT_MS);
    expect(EXEC_TOOL_TIMEOUT_MS).toBeGreaterThanOrEqual(EXEC_MAX_TIMEOUT_MS + 30_000);
    const withServices = codeTools({
      target: TARGET,
      workspaceId: WS_ID,
      repoFullName: 'acme/demo',
      repoProvider: 'atlassian-bitbucket',
      origin: 'https://r.example',
      servicesEnabled: true,
    });
    const start = withServices.find((tool) => tool.def.name === 'code_service_start');
    expect(start?.timeoutMs).toBe(SERVICE_START_TOOL_TIMEOUT_MS);
    expect(SERVICE_START_TOOL_TIMEOUT_MS).toBeGreaterThanOrEqual(6 * 60_000);
  });

  it('renders a timeout and the unreadable variables', () => {
    const rendered = renderRun(
      {
        exitCode: null,
        signal: 'SIGKILL',
        stdout: '',
        stderr: '',
        timedOut: true,
        truncated: false,
        durationMs: 30_000,
        timeoutMs: 30_000,
        unreadableEnv: ['NPM_TOKEN'],
      },
      1_000
    );
    expect(rendered.ok).toBe(false);
    expect(rendered.text).toContain('TIMED OUT after 30s');
    expect(rendered.text).toContain('NPM_TOKEN');
  });

  it('renders a command the sandbox worker was stopped under as interrupted, not as a failure of its own', () => {
    const rendered = renderRun(
      {
        exitCode: null,
        signal: 'SIGTERM',
        stdout: 'Running 12 tests',
        stderr: '',
        timedOut: false,
        interrupted: true,
        truncated: false,
        durationMs: 4_200,
        timeoutMs: 120_000,
        unreadableEnv: [],
      },
      1_000
    );
    expect(rendered.ok).toBe(false);
    expect(rendered.text).toContain('INTERRUPTED');
    expect(rendered.text).toContain('Run it again');
    expect(rendered.text).toContain('Running 12 tests');
  });
});

describe('files', () => {
  it('numbers the lines of a read', async () => {
    client.sbWorkspaceRead.mockResolvedValue({
      ok: true,
      val: {
        path: 'src/a.ts',
        text: 'one\ntwo',
        sizeBytes: 8,
        totalLines: 40,
        startLine: 9,
        endLine: 10,
      },
    });
    const result = await tools()
      .get('code_read_file')!
      .execute({ path: 'src/a.ts', startLine: 9, maxLines: 2 }, context);
    expect(result.content[0]).toEqual({
      type: 'text',
      text: 'src/a.ts — lines 9-10 of 40 (8 B)\n 9\tone\n10\ttwo',
    });
    expect(numberedLines('a\nb', 1)).toBe('1\ta\n2\tb');
  });

  it('turns a worker refusal into a clean error', async () => {
    client.sbWorkspaceEdit.mockResolvedValue({
      ok: false,
      err: { kind: 'op', type: 'edit_conflict', message: 'oldText occurs 2 times', status: 409 },
    });
    const result = await tools()
      .get('code_edit_file')!
      .execute({ path: 'a', oldText: 'x', newText: 'y' }, context);
    expect(result).toEqual({
      content: [{ type: 'text', text: 'oldText occurs 2 times' }],
      isError: true,
      meta: {},
    });
  });
});

describe('git', () => {
  it('pushes through the person’s own write ticket and never echoes it', async () => {
    const gitProxy = {
      base: 'http://delegate:8096/git/ticket-c2VjcmV0/bitbucket.org/',
      insteadOf: 'https://bitbucket.org/',
      expiresAt: '2030-01-01T00:00:00.000Z',
    };
    git.resolveWorkspaceGitAccess.mockResolvedValue({ gitProxy, username: 'alice' });
    client.sbWorkspaceGitPush.mockResolvedValue({
      ok: true,
      val: { branch: 'fix', remoteBranch: 'fix', output: '' },
    });
    const result = await tools().get('code_git_push')!.execute({}, context);
    expect(git.resolveWorkspaceGitAccess).toHaveBeenCalledWith(
      {
        subject: 'auth0|alice',
        origin: 'https://r.example',
        provider: 'atlassian-bitbucket',
        repo: 'acme/demo',
      },
      { write: true }
    );
    expect(client.sbWorkspaceGitPush).toHaveBeenCalledWith(TARGET, { id: WS_ID, gitProxy });
    expect(result.content[0].type === 'text' && result.content[0].text).not.toContain('c2VjcmV0');
    expect(result.content[0].type === 'text' && result.content[0].text).toContain('acme/demo');
  });

  it('commits as the person, on a new branch when asked', async () => {
    git.resolveWorkspaceGitAccess.mockResolvedValue({
      gitProxy: {
        base: 'http://delegate:8096/git/ticket-r/bitbucket.org/',
        insteadOf: 'https://bitbucket.org/',
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
      username: 'alice',
    });
    client.sbWorkspaceGitCommit.mockResolvedValue({
      ok: true,
      val: { branch: 'fix', commit: 'abc123 Fix it' },
    });
    const result = await tools()
      .get('code_git_commit')!
      .execute({ message: 'Fix it', newBranch: 'fix' }, context);
    expect(client.sbWorkspaceGitCommit).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      message: 'Fix it',
      newBranch: 'fix',
      author: { name: 'alice', email: 'alice@example.com' },
    });
    expect(result.content[0]).toEqual({ type: 'text', text: 'Committed on fix: abc123 Fix it' });
  });

  it('refuses a push the grant cannot cover', async () => {
    git.resolveWorkspaceGitAccess.mockResolvedValue('Bitbucket is not connected.');
    const result = await tools().get('code_git_push')!.execute({}, context);
    expect(result.isError).toBe(true);
    expect(client.sbWorkspaceGitPush).not.toHaveBeenCalled();
  });

  it('pushes with the lease only when asked, and says the branch was replaced', async () => {
    const gitProxy = {
      base: 'http://delegate:8096/git/ticket-r/bitbucket.org/',
      insteadOf: 'https://bitbucket.org/',
      expiresAt: '2030-01-01T00:00:00.000Z',
    };
    git.resolveWorkspaceGitAccess.mockResolvedValue({ gitProxy, username: 'alice' });
    client.sbWorkspaceGitPush.mockResolvedValue({
      ok: true,
      val: { branch: 'fix', remoteBranch: 'fix', forced: true, output: '' },
    });
    const result = await tools().get('code_git_push')!.execute({ forceWithLease: true }, context);
    expect(client.sbWorkspaceGitPush).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      gitProxy,
      forceWithLease: true,
    });
    expect(result.content[0].type === 'text' && result.content[0].text).toContain(
      'replaced, with lease'
    );
  });

  it('names an in-progress rebase and its conflicts in the status', async () => {
    client.sbWorkspaceGitStatus.mockResolvedValue({
      ok: true,
      val: {
        branch: 'topic',
        status: 'UU shared.txt',
        diffStat: '',
        inProgress: 'rebase',
        conflicts: ['shared.txt'],
      },
    });
    const result = await tools().get('code_git_status')!.execute({}, context);
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('rebase is IN PROGRESS');
    expect(text).toContain('conflicts in: shared.txt');
    expect(text).toContain('code_git_rebase');
  });
});

describe('the rest of git', () => {
  beforeEach(() => {
    git.resolveWorkspaceGitAccess.mockResolvedValue({
      gitProxy: {
        base: 'http://delegate:8096/git/ticket-r/bitbucket.org/',
        insteadOf: 'https://bitbucket.org/',
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
      username: 'alice',
    });
  });

  it('renders the log as one line a commit, with refs and paging', async () => {
    client.sbWorkspaceGitLog.mockResolvedValue({
      ok: true,
      val: {
        branch: 'main',
        commits: [
          {
            sha: 'a'.repeat(40),
            shortSha: 'aaaaaaa',
            subject: 'Merge topic',
            author: 'Ada',
            email: 'ada@x',
            date: '2026-09-01T10:00:00+00:00',
            refs: ['main', 'origin/main'],
            parents: ['b'.repeat(40), 'c'.repeat(40)],
          },
        ],
        truncated: true,
      },
    });
    const result = await tools()
      .get('code_git_log')!
      .execute({ ref: 'origin/main..HEAD', paths: ['src'], max: 1 }, context);
    expect(client.sbWorkspaceGitLog).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      ref: 'origin/main..HEAD',
      paths: ['src'],
      max: 1,
    });
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('aaaaaaa 2026-09-01 Ada: Merge topic [main, origin/main] (merge)');
    expect(text).toContain('more');
  });

  it('rebases as the person and tells the model how to finish a conflicted one', async () => {
    client.sbWorkspaceGitRebase.mockResolvedValue({
      ok: true,
      val: {
        branch: 'topic',
        completed: false,
        inProgress: 'rebase',
        conflicts: ['shared.txt'],
        output: 'CONFLICT (content): Merge conflict in shared.txt',
      },
    });
    const result = await tools()
      .get('code_git_rebase')!
      .execute({ action: 'start', onto: 'origin/main' }, context);
    expect(client.sbWorkspaceGitRebase).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      action: 'start',
      onto: 'origin/main',
      author: { name: 'alice', email: 'alice@example.com' },
    });
    expect(result.isError).toBeFalsy();
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('stopped on conflicts in: shared.txt');
    expect(text).toContain('action "continue"');

    client.sbWorkspaceGitRebase.mockResolvedValue({
      ok: true,
      val: { branch: 'topic', completed: true, inProgress: null, conflicts: [], output: '' },
    });
    const done = await tools().get('code_git_rebase')!.execute({ action: 'continue' }, context);
    expect(done.content[0].type === 'text' && done.content[0].text).toContain(
      'Rebase completed; now on topic.'
    );
  });

  it('fetches through the person’s read ticket and refuses when there is none', async () => {
    client.sbWorkspaceGitFetch.mockResolvedValue({
      ok: true,
      val: { branch: 'main', output: 'From origin\n   abc..def  main -> origin/main' },
    });
    const fetched = await tools().get('code_git_fetch')!.execute({ prune: true }, context);
    expect(client.sbWorkspaceGitFetch).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      gitProxy: expect.objectContaining({ insteadOf: 'https://bitbucket.org/' }),
      prune: true,
    });
    expect(fetched.content[0].type === 'text' && fetched.content[0].text).toContain(
      'Fetched origin'
    );
    git.resolveWorkspaceGitAccess.mockResolvedValue('Bitbucket is not connected.');
    const refused = await tools().get('code_git_fetch')!.execute({}, context);
    expect(refused.isError).toBe(true);
  });

  it('cleans dry unless told otherwise, and refuses a real clean in read-only mode', async () => {
    client.sbWorkspaceGitClean.mockResolvedValue({
      ok: true,
      val: { branch: 'main', dryRun: true, paths: ['build', 'tmp.log'] },
    });
    const dry = await tools().get('code_git_clean')!.execute({}, context);
    expect(client.sbWorkspaceGitClean).toHaveBeenCalledWith(TARGET, { id: WS_ID, dryRun: true });
    expect(dry.content[0].type === 'text' && dry.content[0].text).toContain('Would remove');
    const refused = await tools()
      .get('code_git_clean')!
      .execute({ dryRun: false }, { ...context, readOnly: true });
    expect(refused.isError).toBe(true);
    expect(client.sbWorkspaceGitClean).toHaveBeenCalledTimes(1);
  });

  it('lists branches with the current one marked and switches by name', async () => {
    client.sbWorkspaceGitBranch.mockResolvedValue({
      ok: true,
      val: {
        branch: 'main',
        output: '',
        local: [
          { name: 'main', current: true, upstream: 'origin/main', sha: 'abc', subject: 'x' },
          { name: 'topic', current: false, upstream: null, sha: 'def', subject: 'y' },
        ],
        remote: [{ name: 'origin/main', sha: 'abc', subject: 'x' }],
      },
    });
    const listed = await tools().get('code_git_branch')!.execute({}, context);
    const text = listed.content[0].type === 'text' ? listed.content[0].text : '';
    expect(text).toContain('* main → origin/main abc x');
    expect(text).toContain('  topic def y');
    expect(text).toContain('origin/main');
    client.sbWorkspaceGitBranch.mockResolvedValue({
      ok: true,
      val: { branch: 'topic', output: "Switched to branch 'topic'", local: [], remote: [] },
    });
    const switched = await tools()
      .get('code_git_branch')!
      .execute({ action: 'switch', name: 'topic' }, context);
    expect(client.sbWorkspaceGitBranch).toHaveBeenLastCalledWith(TARGET, {
      id: WS_ID,
      action: 'switch',
      name: 'topic',
    });
    expect(switched.content[0].type === 'text' && switched.content[0].text).toContain(
      'Now on topic.'
    );
  });

  it('keeps throwing work away and previews from a helper bot, and offers it the rest of git, committing and pushing included', () => {
    for (const withheld of [
      'code_git_reset',
      'code_git_clean',
      'code_preview_start',
      'code_preview_stop',
    ]) {
      expect(WITHHELD_FROM_SUBAGENTS.has(withheld)).toBe(true);
    }
    for (const offered of [
      'code_git_commit',
      'code_git_push',
      'code_git_log',
      'code_git_fetch',
      'code_git_branch',
      'code_git_stash',
      'code_git_rebase',
      'code_git_merge',
      'code_git_sparse_checkout',
      'code_previews',
      'code_preview_logs',
    ]) {
      expect(WITHHELD_FROM_SUBAGENTS.has(offered)).toBe(false);
    }
  });
});

describe('previews', () => {
  const PORT = {
    name: 'app',
    port: 10000,
    token: null,
    url: 'https://r.example/api/code/spaces/p1/chats/chat-1/previews/web/app/',
  };
  const PREVIEW = {
    id: 'pv1',
    name: 'web',
    workspaceId: WS_ID,
    command: 'pnpm dev',
    ports: [PORT],
    port: 10000,
    token: null,
    url: PORT.url,
    status: 'running',
    exitCode: null,
    signal: null,
    startedAt: '2026-09-01T10:00:00.000Z',
    lastUsedAt: '2026-09-01T10:00:00.000Z',
    expiresAt: '2026-09-01T14:00:00.000Z',
  };

  it('starts the server in the chat’s worktree, tells it its address, and answers the link', async () => {
    client.sbPreviewStart.mockResolvedValue({
      ok: true,
      val: { preview: PREVIEW, listening: ['app'], logs: 'ready on 10000' },
    });
    const result = await tools()
      .get('code_preview_start')!
      .execute({ name: 'web', command: 'pnpm dev', waitSeconds: 90 }, context);
    expect(client.sbPreviewStart).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      name: 'web',
      command: 'pnpm dev',
      ports: [{ name: 'app', url: PORT.url }],
      waitMs: 90_000,
    });
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Started and listening.');
    expect(text).toContain(`app (port 10000, PORT): open ${PORT.url}`);
    expect(text).not.toContain('share link');
    expect(text).toContain('ready on 10000');
  });

  it('declares several named ports, mints a share token per port when public, and shows each address', async () => {
    client.sbPreviewStart.mockImplementation(
      async (
        _target: unknown,
        input: { ports: Array<{ name: string; token?: string; url: string }> }
      ) => ({
        ok: true,
        val: {
          preview: {
            ...PREVIEW,
            ports: input.ports.map((port, index) => ({
              name: port.name,
              port: 10000 + index,
              token: port.token ?? null,
              url: port.url,
            })),
          },
          listening: ['web'],
          logs: '',
        },
      })
    );
    const result = await tools()
      .get('code_preview_start')!
      .execute({ name: 'full', command: 'pnpm dev', ports: ['web', 'api'], public: true }, context);
    const sent = client.sbPreviewStart.mock.calls[0][1];
    expect(sent.ports.map((port: { name: string }) => port.name)).toEqual(['web', 'api']);
    for (const port of sent.ports) {
      expect(port.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(port.url).toBe(`https://r.example/api/code/preview/${port.token}/`);
    }
    expect(sent.ports[0].token).not.toBe(sent.ports[1].token);
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('Started and listening on web (not yet on api');
    expect(text).toContain(
      'web (port 10000, PORT): open https://r.example/api/code/spaces/p1/chats/chat-1/previews/full/app/'
    );
    expect(text).toContain(
      'api (port 10001): open https://r.example/api/code/spaces/p1/chats/chat-1/previews/full/ports/api/'
    );
    expect(text).toContain(
      `share link (no sign-in): https://r.example/api/code/preview/${sent.ports[1].token}/`
    );
    const refused = await tools()
      .get('code_preview_start')!
      .execute({ name: 'full', command: 'pnpm dev', ports: ['web', 'web'] }, context);
    expect(refused.isError).toBe(true);
  });

  it('started with a base path, asks the worker to keep it and answers the one address the app is served at', async () => {
    client.sbPreviewStart.mockImplementation(
      async (
        _target: unknown,
        input: { ports: Array<{ name: string; token?: string; url: string }> }
      ) => ({
        ok: true,
        val: {
          preview: {
            ...PREVIEW,
            ports: input.ports.map((port, index) => ({
              name: port.name,
              port: 10000 + index,
              token: port.token ?? null,
              url: port.url,
              basePath: new URL(port.url).pathname.replace(/\/$/, ''),
            })),
          },
          listening: ['app'],
          logs: '',
        },
      })
    );
    const result = await tools()
      .get('code_preview_start')!
      .execute({ name: 'web', command: 'pnpm dev', public: true, basePath: true }, context);
    const sent = client.sbPreviewStart.mock.calls[0][1];
    expect(sent.basePath).toBe(true);
    const shared = `/api/code/preview/${sent.ports[0].token}`;
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain(`app (port 10000, PORT): open https://r.example${shared}/`);
    expect(text).toContain(`served under base path ${shared} — a share link, no sign-in`);
    // The signed-in address would ask the app for a path it does not serve.
    expect(text).not.toContain('/previews/web/app/');
    // A sandbox on an older worker starts it and ignores the option: the
    // preview is stopped and the model is told, not left with a server
    // that answers 404 to everything.
    client.sbPreviewStart.mockResolvedValue({
      ok: true,
      val: { preview: PREVIEW, listening: ['app'], logs: '' },
    });
    client.sbPreviewStop.mockResolvedValue({ ok: true, val: PREVIEW });
    const ignored = await tools()
      .get('code_preview_start')!
      .execute({ name: 'web', command: 'pnpm dev', basePath: true }, context);
    expect(ignored.isError).toBe(true);
    expect(ignored.content[0].type === 'text' && ignored.content[0].text).toContain('older worker');
    expect(client.sbPreviewStop).toHaveBeenCalledWith(TARGET, 'web');
    // Without the option nothing is asked of the worker.
    client.sbPreviewStart.mockClear();
    await tools().get('code_preview_start')!.execute({ name: 'web', command: 'pnpm dev' }, context);
    expect(client.sbPreviewStart.mock.calls[0][1]).not.toHaveProperty('basePath');
  });

  it('reports a server that exited before listening as an error, with its output', async () => {
    client.sbPreviewStart.mockResolvedValue({
      ok: true,
      val: {
        preview: { ...PREVIEW, status: 'exited', exitCode: 1 },
        listening: [],
        logs: 'Error: Cannot find module',
      },
    });
    const result = await tools()
      .get('code_preview_start')!
      .execute({ name: 'web', command: 'pnpm dev' }, context);
    expect(result.isError).toBe(true);
    const text = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(text).toContain('exited before listening (code 1)');
    expect(text).toContain('Cannot find module');
  });

  it('lists, reads logs and stops by name', async () => {
    client.sbPreviewList.mockResolvedValue({ ok: true, val: [PREVIEW] });
    const listed = await tools().get('code_previews')!.execute({}, context);
    expect(listed.content[0].type === 'text' && listed.content[0].text).toContain(
      'web: running, `pnpm dev`'
    );
    client.sbPreviewLogs.mockResolvedValue({
      ok: true,
      val: { preview: PREVIEW, logs: 'GET / 200', truncated: false, count: 1 },
    });
    const logs = await tools()
      .get('code_preview_logs')!
      .execute({ name: 'web', lines: 10 }, context);
    expect(client.sbPreviewLogs).toHaveBeenCalledWith(TARGET, { name: 'web', lines: 10 });
    expect(logs.content[0].type === 'text' && logs.content[0].text).toContain('GET / 200');
    client.sbPreviewStop.mockResolvedValue({ ok: true, val: PREVIEW });
    const stopped = await tools().get('code_preview_stop')!.execute({ name: 'web' }, context);
    expect(client.sbPreviewStop).toHaveBeenCalledWith(TARGET, 'web');
    expect(stopped.content[0].type === 'text' && stopped.content[0].text).toContain(
      'Stopped web (port 10000 back in the pool)'
    );
    const refused = await tools()
      .get('code_preview_stop')!
      .execute({ name: 'web' }, { ...context, readOnly: true });
    expect(refused.isError).toBe(true);
  });
});

describe('a helper bot’s own worktree', () => {
  const SUB_ID = '33333333-3333-4333-8333-333333333333';
  const reply = (content: unknown[], stopReason: string) => ({
    ok: true,
    val: { content, stopReason, usage: { inputTokens: 1, outputTokens: 1 } },
  });
  /** A model that writes one file, then reports. */
  function writingModel() {
    const replies = [
      reply(
        [
          {
            type: 'tool_use',
            id: 'u1',
            name: 'code_write_file',
            input: { path: 'notes.md', content: 'hello' },
          },
        ],
        'tool_use'
      ),
      reply([{ type: 'text', text: 'Wrote notes.md.' }], 'end_turn'),
    ];
    let index = 0;
    return {
      provider: { complete: jest.fn(async () => replies[Math.min(index++, replies.length - 1)]) },
      modelConfigId: 'model-1',
      providerName: 'anthropic',
      model: 'claude-x',
      maxOutputTokens: 4096,
    };
  }
  const delegating = (): LocalToolContext =>
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a fake model for the loop
    ({ ...context, toolUseId: 'toolu_01AbCdEfGh', llm: writingModel() }) as LocalToolContext;

  beforeEach(() => {
    git.resolveWorkspaceGitAccess.mockResolvedValue({ username: 'alice', gitProxy: {} });
    client.sbWorkspaceGet.mockResolvedValue({
      ok: true,
      val: { id: WS_ID, branch: 'renkei/abc123', parentId: 'base-1', status: 'ready' },
    });
    client.sbWorkspaceWorktree.mockResolvedValue({
      ok: true,
      val: { id: SUB_ID, branch: 'renkei/abc123-sub-abcdefgh', parentId: 'base-1' },
    });
    client.sbWorkspaceWrite.mockResolvedValue({ ok: true, val: { path: 'notes.md', bytes: 5 } });
    client.sbWorkspaceGitStatus.mockResolvedValue({
      ok: true,
      // A clean tree as git reports it: the branch line and nothing changed.
      val: {
        branch: 'renkei/abc123-sub-abcdefgh',
        status: '## renkei/abc123-sub-abcdefgh',
        changes: '',
        inProgress: null,
        conflicts: [],
      },
    });
    client.sbWorkspaceGitCommit.mockResolvedValue({
      ok: true,
      val: { branch: 'renkei/abc123-sub-abcdefgh', commit: 'abc1234 wip' },
    });
    client.sbWorkspaceDelete.mockResolvedValue({ ok: true, val: { id: SUB_ID } });
  });

  it('starts at the chat’s branch, takes the helper bot’s writes, and is removed with the branch named', async () => {
    const result = await tools()
      .get('code_delegate')!
      .execute({ task: 'write notes.md' }, delegating());
    expect(client.sbWorkspaceWorktree).toHaveBeenCalledWith(TARGET, {
      baseId: 'base-1',
      branch: 'renkei/abc123-sub-abcdefgh',
      startLocal: 'renkei/abc123',
    });
    // The write landed in the sub-agent's worktree, not the chat's.
    expect(client.sbWorkspaceWrite.mock.calls[0][1]).toMatchObject({ id: SUB_ID });
    // Nothing was left uncommitted — git's status still has its branch line,
    // which is not a change — so there is no work-in-progress commit to make.
    expect(client.sbWorkspaceGitCommit).not.toHaveBeenCalled();
    expect(client.sbWorkspaceDelete).toHaveBeenCalledWith(TARGET, SUB_ID);
    const text = result.content.map((block) => block.text).join('\n');
    expect(text).toContain('Wrote notes.md.');
    expect(text).toContain('code_git_merge (action "start", ref "renkei/abc123-sub-abcdefgh")');
  });

  it('commits what the helper bot left uncommitted before the worktree goes', async () => {
    client.sbWorkspaceGitStatus.mockResolvedValue({
      ok: true,
      val: {
        branch: 'renkei/abc123-sub-abcdefgh',
        status: '## renkei/abc123-sub-abcdefgh\n?? notes.md',
        changes: '?? notes.md',
        inProgress: null,
        conflicts: [],
      },
    });
    const result = await tools()
      .get('code_delegate')!
      .execute({ task: 'write notes.md' }, delegating());
    expect(client.sbWorkspaceGitCommit).toHaveBeenCalledWith(
      TARGET,
      expect.objectContaining({ id: SUB_ID, author: { name: 'alice', email: 'alice@example.com' } })
    );
    expect(client.sbWorkspaceDelete).toHaveBeenCalledWith(TARGET, SUB_ID);
    expect(result.content.map((block) => block.text).join('\n')).toContain(
      'committed on renkei/abc123-sub-abcdefgh as work in progress'
    );
  });

  it('keeps the worktree when the leftovers cannot be committed', async () => {
    client.sbWorkspaceGitStatus.mockResolvedValue({
      ok: true,
      val: {
        branch: 'x',
        status: '## x\n?? notes.md',
        changes: '?? notes.md',
        inProgress: null,
        conflicts: [],
      },
    });
    client.sbWorkspaceGitCommit.mockResolvedValue({
      ok: false,
      err: { kind: 'op', type: 'git_failed', message: 'nope', status: 409 },
    });
    await tools().get('code_delegate')!.execute({ task: 'write notes.md' }, delegating());
    expect(client.sbWorkspaceDelete).not.toHaveBeenCalled();
  });

  it('works in the chat’s checkout when the chat is not on a branch', async () => {
    client.sbWorkspaceGet.mockResolvedValue({
      ok: true,
      val: { id: WS_ID, branch: 'HEAD', parentId: 'base-1', status: 'ready' },
    });
    const result = await tools()
      .get('code_delegate')!
      .execute({ task: 'write notes.md' }, delegating());
    expect(client.sbWorkspaceWorktree).not.toHaveBeenCalled();
    expect(client.sbWorkspaceWrite.mock.calls[0][1]).toMatchObject({ id: WS_ID });
    expect(result.content.map((block) => block.text).join('\n')).toContain(
      'not on a branch right now'
    );
  });
});

describe('code_git_cleanup_branch', () => {
  const host = jest.requireMock<{ hostAdapterFor: jest.Mock }>('./repo-host');
  const cleanup = jest.requireMock<{ deleteRemoteBranch: jest.Mock }>('./branch-cleanup');
  const spaces = jest.requireMock<{ getSpaceRow: jest.Mock }>('@/lib/chat/spaces');
  // The context's chat is chat-1, so its own branch is renkei/chat-1.
  const openPullRequests = (sourceBranches: string[]) =>
    host.hostAdapterFor.mockReturnValue({
      listPullRequests: jest.fn().mockResolvedValue({
        ok: true,
        pullRequests: sourceBranches.map((sourceBranch) => ({ sourceBranch })),
        hasMore: false,
      }),
    });
  const run = (input: Record<string, unknown>, extra: Partial<LocalToolContext> = {}) =>
    tools()
      .get('code_git_cleanup_branch')!
      .execute(input, { ...context, ...extra });
  const textOf = (result: { content: { type: string; text?: string }[] }) =>
    result.content.map((block) => block.text ?? '').join('');

  beforeEach(() => {
    spaces.getSpaceRow.mockResolvedValue({ id: 'p1', repo: { branch: 'main' } });
    openPullRequests([]);
    cleanup.deleteRemoteBranch.mockResolvedValue({ ok: true, existed: true });
    client.sbWorkspaceGitBranch.mockResolvedValue({
      ok: true,
      val: { branch: 'renkei/chat-1', output: '' },
    });
    client.sbWorkspaceGitStatus.mockResolvedValue({ ok: true, val: { changes: false } });
    client.sbWorkspaceDelete.mockResolvedValue({ ok: true, val: null });
  });

  it("deletes a helper bot's branch on the remote and here, leaving the chat's worktree", async () => {
    const result = await run({ branch: 'renkei/chat-1-sub-1a2b3c4d' });
    expect(result.isError).toBe(false);
    expect(cleanup.deleteRemoteBranch).toHaveBeenCalledWith(
      expect.objectContaining({ branch: 'renkei/chat-1-sub-1a2b3c4d', subject: 'auth0|alice' })
    );
    expect(client.sbWorkspaceGitBranch).toHaveBeenCalledWith(TARGET, {
      id: WS_ID,
      action: 'delete',
      name: 'renkei/chat-1-sub-1a2b3c4d',
      force: true,
    });
    expect(client.sbWorkspaceDelete).not.toHaveBeenCalled();
    expect(textOf(result)).toContain('Deleted renkei/chat-1-sub-1a2b3c4d on the remote.');
  });

  it("deletes the chat's own branch with its worktree, and keeps the remote one when asked", async () => {
    const result = await run({ branch: 'renkei/chat-1', remote: false });
    expect(cleanup.deleteRemoteBranch).not.toHaveBeenCalled();
    expect(client.sbWorkspaceDelete).toHaveBeenCalledWith(TARGET, WS_ID);
    expect(textOf(result)).toContain('Removed this chat’s worktree');
  });

  it("refuses the chat's own branch while its worktree has uncommitted changes", async () => {
    client.sbWorkspaceGitStatus.mockResolvedValue({ ok: true, val: { changes: true } });
    const result = await run({ branch: 'renkei/chat-1' });
    expect(result.isError).toBe(true);
    expect(cleanup.deleteRemoteBranch).not.toHaveBeenCalled();
    expect(client.sbWorkspaceDelete).not.toHaveBeenCalled();
  });

  it("refuses another chat's branch, the base branch and one with an open pull request, touching nothing", async () => {
    expect(textOf(await run({ branch: 'renkei/ffffff000000' }))).toContain('not this chat’s');
    expect(textOf(await run({ branch: 'main' }))).toContain('base branch');
    openPullRequests(['renkei/chat-1-fix']);
    expect(textOf(await run({ branch: 'renkei/chat-1-fix' }))).toContain('open pull request');
    expect(cleanup.deleteRemoteBranch).not.toHaveBeenCalled();
    expect(client.sbWorkspaceGitBranch).not.toHaveBeenCalled();
  });

  it('stops before anything local when the remote refuses', async () => {
    cleanup.deleteRemoteBranch.mockResolvedValue({ ok: false, error: 'GitHub API 403' });
    const result = await run({ branch: 'renkei/chat-1-fix' });
    expect(result.isError).toBe(true);
    expect(client.sbWorkspaceGitBranch).not.toHaveBeenCalled();
  });

  it('is refused in read-only mode, and kept from helper bots', async () => {
    expect((await run({ branch: 'renkei/chat-1-fix' }, { readOnly: true })).isError).toBe(true);
    expect(WITHHELD_FROM_SUBAGENTS.has('code_git_cleanup_branch')).toBe(true);
  });
});
