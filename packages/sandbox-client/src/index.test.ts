/* eslint-disable @typescript-eslint/consistent-type-assertions */
jest.mock('@renkei/settings', () => ({ getOrgSettings: jest.fn() }));
/**
 * The sandbox worker client's own contract: every op is a bearer-authed
 * POST to SANDBOX_WORKER_URL, a missing config answers 'unconfigured'
 * rather than an open call, a non-2xx or malformed body maps to a typed
 * error instead of throwing, and clientFailure phrases each error tag the
 * same way for every caller.
 */

import { useTestDataStore } from '@renkei/db/testing';
import {
  sandboxConfig,
  sbFetchUrl,
  sbListFiles,
  sbStatFile,
  sbReadFile,
  sbWriteFile,
  sbDeleteFile,
  sbWorkspaceGitShow,
  sbChartRender,
  sbChartStage,
  sandboxChartsEnabled,
  sandboxBrowserEnabled,
  clientFailure,
  sbWorkspaceGet,
  sbWorkspaceExec,
  sbRunScript,
  sbRunToolScript,
  sandboxScriptsServed,
  sandboxFeatures,
  sbCapabilities,
  resetSandboxCapabilitiesForTests,
  setRetryDelayForTests,
  sbWorkspaceGitLog,
  sbWorkspaceGitRebase,
  sbWorkspaceGitStatus,
  sbWorkspaceGitPush,
  sbPreviewStart,
  sbPreviewProxyTarget,
} from './index';

const { getOrgSettings } = jest.requireMock<{ getOrgSettings: jest.Mock }>('@renkei/settings');

/** An organization with every sandbox switch as given (default: all on). */
function orgWith(overrides: Record<string, boolean> = {}): void {
  getOrgSettings.mockResolvedValue({
    ok: true,
    val: {
      sandboxBrowserEnabled: true,
      sandboxChartsEnabled: true,
      sandboxWorkspacesEnabled: true,
      sandboxServicesEnabled: true,
      sandboxScriptsEnabled: true,
      sandboxScriptsAllowNetwork: false,
      ...overrides,
    },
  });
}

/** The worker's /health, answering the given capabilities. */
function workerCan(capabilities: Record<string, unknown> | null): jest.SpiedFunction<typeof fetch> {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) =>
      String(input).endsWith('/health')
        ? capabilities
          ? new Response(JSON.stringify({ ok: true, capabilities }))
          : new Response('not json', { status: 500 })
        : new Response('{}', { status: 404 })
    );
}

/** A ready workspace as the worker answers it, for the retry test. */
function readyWorkspaceWire() {
  return {
    id: 'ws-1',
    provider: 'atlassian-bitbucket',
    repoFullName: 'acme/billing',
    branch: 'main',
    status: 'ready',
    error: null,
    sizeBytes: 10,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-02-01T00:00:00.000Z',
    worker: null,
  };
}

const TARGET = { subject: 'auth0|alice' };
const WIRE_FILE = {
  id: 'file-1',
  filename: 'report.pdf',
  contentType: 'application/pdf',
  sizeBytes: 5,
  source: 'fetch:example.test',
  batchId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  expiresAt: '2026-01-02T00:00:00.000Z',
};

const ORIGINAL_ENV = process.env;

// No instance has registered: every call goes to the shared address,
// which is what these tests are about (routing.test.ts has the rest).
const db = useTestDataStore();

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    SANDBOX_WORKER_URL: 'http://sandbox.internal:8092',
    SANDBOX_WORKER_API_KEY: 'test-key',
  };
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
});

describe('sandboxConfig', () => {
  it('reads the URL/key pair, trimming a trailing slash off the URL', () => {
    process.env.SANDBOX_WORKER_URL = 'http://sandbox.internal:8092/';
    expect(sandboxConfig()).toEqual({ url: 'http://sandbox.internal:8092', key: 'test-key' });
  });

  it('is null when either half of the pair is missing', () => {
    delete process.env.SANDBOX_WORKER_API_KEY;
    expect(sandboxConfig()).toBeNull();
  });
});

describe('sbFetchUrl / sbListFiles / sbStatFile / sbDeleteFile (JSON ops)', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('answers unconfigured without any network call when the worker is not set up', async () => {
    delete process.env.SANDBOX_WORKER_URL;
    fetchSpy = jest.spyOn(globalThis, 'fetch');

    const result = await sbListFiles(TARGET);

    expect(result).toEqual({ ok: false, err: { kind: 'unconfigured' } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('POSTs to /v1/fetch with the bearer key and the target merged into the body', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(WIRE_FILE), { status: 200 }));

    const result = await sbFetchUrl(TARGET, {
      url: 'https://example.test/a.pdf',
      filename: 'report.pdf',
    });

    expect(result).toEqual({ ok: true, val: WIRE_FILE });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://sandbox.internal:8092/v1/fetch');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      ...TARGET,
      url: 'https://example.test/a.pdf',
      filename: 'report.pdf',
    });
  });

  it('threads an optional batchId through sbListFiles, and omits it when absent', async () => {
    const listResponse = () =>
      new Response(JSON.stringify({ files: [WIRE_FILE] }), { status: 200 });
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(listResponse())
      .mockResolvedValueOnce(listResponse());

    await sbListFiles(TARGET, 'batch-1');
    const [, withBatch] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(withBatch.body))).toMatchObject({ batchId: 'batch-1' });

    await sbListFiles(TARGET);
    const [, withoutBatch] = fetchSpy.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(withoutBatch.body))).not.toHaveProperty('batchId');
  });

  it('refuses a malformed file in a list response rather than dropping it silently', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ files: [{ id: 'file-1' }] }), { status: 200 })
      );

    const result = await sbListFiles(TARGET);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.err.kind).toBe('unreachable');
  });

  it('maps a non-2xx response body to a typed op error', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { type: 'not_found', message: 'gone' } }), {
        status: 404,
      })
    );

    const result = await sbStatFile(TARGET, 'file-1');

    expect(result).toEqual({
      ok: false,
      err: { kind: 'op', type: 'not_found', message: 'gone', status: 404 },
    });
  });

  it('maps a network failure to unreachable', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await sbDeleteFile(TARGET, 'file-1');

    if (result.ok) throw new Error('expected failure');
    expect(result.err).toEqual({ kind: 'unreachable', message: 'ECONNREFUSED' });
    // A delete is never repeated on its own: one call, one failure.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retries a workspace read through a worker restart — refused, draining, then back', async () => {
    const waited: number[] = [];
    setRetryDelayForTests(async (ms) => {
      waited.push(ms);
    });
    try {
      const refused = Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNREFUSED' },
      });
      fetchSpy = jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(refused)
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { type: 'shutting_down', message: 'stopping' } }), {
            status: 503,
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ workspace: readyWorkspaceWire() }), { status: 200 })
        );
      const result = await sbWorkspaceGet(TARGET, 'ws-1');
      expect(result.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(waited).toEqual([1_000, 2_000]);
    } finally {
      setRetryDelayForTests(null);
    }
  });

  it('gives up on a read after the retry budget, and never retries a command or a timeout', async () => {
    setRetryDelayForTests(async () => {});
    try {
      const reset = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
      fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(reset);
      const read = await sbWorkspaceGet(TARGET, 'ws-1');
      expect(read.ok).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(4);

      fetchSpy.mockClear();
      const ran = await sbWorkspaceExec(TARGET, { id: 'ws-1', command: 'pnpm test' });
      expect(ran.ok).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      fetchSpy.mockClear();
      const timeout = Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      });
      fetchSpy.mockRejectedValue(timeout);
      const slow = await sbWorkspaceGet(TARGET, 'ws-1');
      expect(slow.ok).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      setRetryDelayForTests(null);
    }
  });

  it('stops waiting on a command when the caller’s signal fires, and says so', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const aborted = () =>
            reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }));
          // As fetch does: a signal that fired before the call rejects at once.
          if (init?.signal?.aborted) aborted();
          else init?.signal?.addEventListener('abort', aborted);
        })
    );
    const controller = new AbortController();
    const pending = sbWorkspaceExec(
      TARGET,
      { id: 'ws-1', command: 'sleep 200' },
      { signal: controller.signal }
    );
    controller.abort();
    const ran = await pending;
    expect(ran).toEqual({
      ok: false,
      err: { kind: 'unreachable', message: 'The command was stopped.' },
    });
  });

  it('reads an interrupted command back as such', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          exitCode: null,
          signal: 'SIGTERM',
          stdout: 'begun',
          stderr: '',
          timedOut: false,
          interrupted: true,
          truncated: false,
          durationMs: 1200,
          timeoutMs: 120000,
          sizeBytes: 10,
          unreadableEnv: [],
        }),
        { status: 200 }
      )
    );
    const ran = await sbWorkspaceExec(TARGET, { id: 'ws-1', command: 'sleep 30' });
    if (!ran.ok) throw new Error('expected a result');
    expect(ran.val).toMatchObject({ interrupted: true, timedOut: false, exitCode: null });
  });

  it('requires deleted: true in the response, not just a 2xx', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ deleted: false }), { status: 200 }));

    const result = await sbDeleteFile(TARGET, 'file-1');

    expect(result.ok).toBe(false);
  });
});

describe('sbRunScript', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it('reads what the worker can do from /health, and nothing from an unreadable answer', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            capabilities: {
              browser: true,
              charts: false,
              workspaces: true,
              services: false,
              scripts: 'network_only',
              toolScripts: 'isolated',
            },
          })
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await sbCapabilities()).toEqual({
      browser: true,
      charts: false,
      workspaces: true,
      services: false,
      scripts: 'network_only',
      toolScripts: 'isolated',
    });
    expect(fetchSpy.mock.calls[0]![0]).toBe('http://sandbox.internal:8092/health');
    expect(await sbCapabilities()).toBeNull();
    expect(await sbCapabilities()).toBeNull();
  });

  it('offers scripts only where the org has them on AND the worker can isolate a run, or the org accepted its network', async () => {
    resetSandboxCapabilitiesForTests();
    orgWith({ sandboxScriptsEnabled: true, sandboxScriptsAllowNetwork: false });
    fetchSpy = workerCan({ scripts: 'network_only' });
    expect(await sandboxScriptsServed()).toBe(false);
    // The worker's answer is remembered: one probe for many calls.
    expect(await sandboxScriptsServed()).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    orgWith({ sandboxScriptsEnabled: true, sandboxScriptsAllowNetwork: true });
    const features = await sandboxFeatures();
    expect(features.scripts).toBe(true);
    expect(features.scriptsNetworkShared).toBe(true);

    orgWith({ sandboxScriptsEnabled: false, sandboxScriptsAllowNetwork: true });
    expect(await sandboxScriptsServed()).toBe(false);
    resetSandboxCapabilitiesForTests();
  });

  it('keeps offering scripts where the worker isolates them, or cannot be asked', async () => {
    orgWith({ sandboxScriptsEnabled: true });
    for (const capabilities of [{ scripts: 'isolated' }, null]) {
      resetSandboxCapabilitiesForTests();
      fetchSpy?.mockRestore();
      fetchSpy = workerCan(capabilities);
      const features = await sandboxFeatures();
      expect(features.scripts).toBe(true);
      expect(features.scriptsNetworkShared).toBe(false);
    }
    resetSandboxCapabilitiesForTests();
  });

  it('POSTs to /v1/scripts/run with the target merged in and reads the outcome back', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          exitCode: 0,
          signal: null,
          stdout: 'matched 2\n',
          stderr: '',
          timedOut: false,
          interrupted: false,
          truncated: false,
          durationMs: 900,
          timeoutMs: 60000,
          inputs: [{ id: 'file-1', filename: 'report.pdf', path: 'in/report.pdf', sizeBytes: 5 }],
          outputs: [{ ...WIRE_FILE, id: 'file-2', filename: 'matched.csv', source: 'script' }],
          skippedOutputs: [{ filename: '.cache', reason: 'not a name a staged file may carry' }],
          networkIsolated: true,
          uidIsolated: true,
        }),
        { status: 200 }
      )
    );
    const ran = await sbRunScript(TARGET, { code: 'print(1)', files: ['file-1'], timeoutMs: 5000 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://sandbox.internal:8092/v1/scripts/run');
    expect(JSON.parse(String(init?.body))).toEqual({
      ...TARGET,
      code: 'print(1)',
      files: ['file-1'],
      timeoutMs: 5000,
    });
    if (!ran.ok) throw new Error('expected a result');
    expect(ran.val.outputs).toEqual([
      { ...WIRE_FILE, id: 'file-2', filename: 'matched.csv', source: 'script' },
    ]);
    expect(ran.val.inputs).toEqual([
      { id: 'file-1', filename: 'report.pdf', path: 'in/report.pdf', sizeBytes: 5 },
    ]);
    expect(ran.val.skippedOutputs).toHaveLength(1);
    expect(ran.val.networkIsolated).toBe(true);
  });

  it('refuses a malformed output in the answer rather than dropping it silently', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ exitCode: 0, stdout: '', stderr: '', outputs: [{ id: 'x' }] }),
          { status: 200 }
        )
      );
    const ran = await sbRunScript(TARGET, { code: 'print(1)' });
    expect(ran.ok).toBe(false);
  });

  it('maps a worker refusal to a typed op error the surfaces can phrase', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { type: 'busy', message: 'wait' } }), { status: 429 })
      );
    const ran = await sbRunScript(TARGET, { code: 'print(1)' });
    expect(ran).toEqual({
      ok: false,
      err: { kind: 'op', type: 'busy', message: 'wait', status: 429 },
    });
    expect(
      clientFailure({ kind: 'op', type: 'busy', message: undefined, status: 429 }).status
    ).toBe(429);
    expect(
      clientFailure({ kind: 'op', type: 'scripts_unavailable', message: undefined, status: 503 })
        .message
    ).toContain('not enabled');
  });
});

describe('sbRunToolScript', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  const stream = (...lines: unknown[]) =>
    new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(''), { status: 200 });

  it('makes each call the script asks for, posts its answer back, and reads the outcome', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) =>
        String(url).endsWith('/tools/run')
          ? stream(
              { type: 'call', runId: 'run-1', id: 0, tool: 'jira_search', args: { jql: 'x' } },
              { type: 'done', exitCode: 0, stdout: 'ok', stderr: '', calls: 1, returned: [1] }
            )
          : new Response(JSON.stringify({ ok: true }))
      );
    const onCall = jest.fn(async () => ({ text: '3 issues', data: null, isError: false }));
    const ran = await sbRunToolScript(TARGET, { code: 'return 1' }, { onCall });
    if (!ran.ok) throw new Error('expected a result');
    expect(onCall).toHaveBeenCalledWith({ id: 0, tool: 'jira_search', args: { jql: 'x' } });
    expect(ran.val).toMatchObject({ exitCode: 0, stdout: 'ok', calls: 1, returned: [1] });
    const answered = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/tools/answer'));
    expect(JSON.parse(String(answered?.[1]?.body))).toEqual({
      ...TARGET,
      runId: 'run-1',
      id: 0,
      result: { text: '3 issues', data: null, isError: false },
    });
  });

  it('asked to stop, tells the worker which run and still reads what the script had', async () => {
    const stop = new AbortController();
    stop.abort();
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/tools/run')
        ? stream(
            { type: 'started', runId: 'run-9' },
            { type: 'beat' },
            {
              type: 'done',
              exitCode: 0,
              stdout: 'read 3 of 9',
              stderr: '',
              interrupted: true,
              stopped: 'stopped',
              calls: 3,
              returned: { read: 3 },
            }
          )
        : new Response(JSON.stringify({ ok: true }))
    );
    const ran = await sbRunToolScript(
      TARGET,
      { code: 'return 1' },
      { onCall: async () => ({ text: '', data: null, isError: false }), stop: stop.signal }
    );
    if (!ran.ok) throw new Error('expected a result');
    expect(ran.val).toMatchObject({
      stopped: 'stopped',
      interrupted: true,
      stdout: 'read 3 of 9',
      returned: { read: 3 },
    });
    const stopped = fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/tools/stop'));
    expect(stopped).toHaveLength(1);
    expect(JSON.parse(String(stopped[0][1]?.body))).toEqual({ ...TARGET, runId: 'run-9' });
  });

  it('sends what an earlier run kept, and tells each step as it changes', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/tools/run')
        ? stream(
            { type: 'started', runId: 'run-2' },
            { type: 'step', runId: 'run-2', key: 'Finding', name: 'Finding', state: 'kept' },
            { type: 'step', runId: 'run-2', key: 'Totalling', name: 'Totalling', state: 'working' },
            { type: 'call', runId: 'run-2', id: 0, tool: 'total', args: {}, step: 'Totalling' },
            {
              type: 'step',
              runId: 'run-2',
              key: 'Totalling',
              name: 'Totalling',
              state: 'done',
              value: 7,
            },
            { type: 'step', runId: 'run-2', key: 'Odd', state: 'paused' },
            { type: 'done', exitCode: 0, stdout: '', stderr: '', calls: 1 }
          )
        : new Response(JSON.stringify({ ok: true }))
    );
    const steps: unknown[] = [];
    const onCall = jest.fn(async () => ({ text: '7', data: 7, isError: false }));
    await sbRunToolScript(
      TARGET,
      { code: 'return 1', saved: { Finding: ['A'] } },
      { onCall, onStep: (step) => steps.push(step) }
    );
    const started = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/tools/run'));
    expect(JSON.parse(String(started?.[1]?.body)).saved).toEqual({ Finding: ['A'] });
    expect(steps).toEqual([
      { key: 'Finding', name: 'Finding', state: 'kept' },
      { key: 'Totalling', name: 'Totalling', state: 'working' },
      { key: 'Totalling', name: 'Totalling', state: 'done', value: 7 },
    ]);
    expect(onCall).toHaveBeenCalledWith({ id: 0, tool: 'total', args: {}, step: 'Totalling' });
  });

  it('answers a call whose handler threw as a failed call', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) =>
        String(url).endsWith('/tools/run')
          ? stream(
              { type: 'call', runId: 'run-1', id: 4, tool: 'x', args: {} },
              { type: 'done', exitCode: 1, stdout: '', stderr: 'boom' }
            )
          : new Response(JSON.stringify({ ok: true }))
      );
    await sbRunToolScript(
      TARGET,
      { code: 'x' },
      {
        onCall: async () => {
          throw new Error('no such tool');
        },
      }
    );
    const answered = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/tools/answer'));
    expect(JSON.parse(String(answered?.[1]?.body)).result).toEqual({
      text: 'x failed: no such tool',
      data: null,
      isError: true,
    });
  });

  it('says the worker went away when the stream ends with no outcome', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(stream());
    const ran = await sbRunToolScript(TARGET, { code: 'x' }, { onCall: jest.fn() });
    expect(ran).toEqual({
      ok: false,
      err: { kind: 'unreachable', message: 'The sandbox service stopped answering mid-script.' },
    });
  });

  it('maps a refusal before the run to a typed op error', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { type: 'busy', message: 'already running' } }), {
        status: 429,
      })
    );
    const ran = await sbRunToolScript(TARGET, { code: 'x' }, { onCall: jest.fn() });
    expect(ran).toEqual({
      ok: false,
      err: { kind: 'op', type: 'busy', message: 'already running', status: 429 },
    });
  });
});

describe('sbReadFile', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('reads the filename off a header and the bytes off the body', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'x-sandbox-filename': 'report.pdf', 'content-type': 'application/pdf' },
      })
    );

    const result = await sbReadFile(TARGET, 'file-1');

    if (!result.ok) throw new Error('expected success');
    expect(result.val.filename).toBe('report.pdf');
    expect(result.val.contentType).toBe('application/pdf');
    expect(Array.from(result.val.bytes)).toEqual([1, 2, 3]);
  });

  it('URL-decodes a percent-encoded filename header', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array(), {
        status: 200,
        headers: { 'x-sandbox-filename': encodeURIComponent('a report.pdf') },
      })
    );

    const result = await sbReadFile(TARGET, 'file-1');

    if (!result.ok) throw new Error('expected success');
    expect(result.val.filename).toBe('a report.pdf');
  });
});

describe('sbWriteFile', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('answers unconfigured without any network call when the worker is not set up', async () => {
    delete process.env.SANDBOX_WORKER_API_KEY;
    fetchSpy = jest.spyOn(globalThis, 'fetch');

    const result = await sbWriteFile(TARGET, { filename: 'x.md' }, new Uint8Array([1]));

    expect(result).toEqual({ ok: false, err: { kind: 'unconfigured' } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('puts target + metadata on the query string and the raw bytes as the body', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(WIRE_FILE), { status: 200 }));

    const bytes = new Uint8Array([104, 105]); // "hi"
    const result = await sbWriteFile(
      TARGET,
      {
        filename: 'report.pdf',
        contentType: 'application/pdf',
        source: 'document-ocr-pipeline',
        batchId: 'batch-1',
      },
      bytes
    );

    expect(result).toEqual({ ok: true, val: WIRE_FILE });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/v1/write?');
    const query = new URL(url).searchParams;
    expect(query.get('subject')).toBe(TARGET.subject);
    expect(query.get('filename')).toBe('report.pdf');
    expect(query.get('contentType')).toBe('application/pdf');
    expect(query.get('source')).toBe('document-ocr-pipeline');
    expect(query.get('batchId')).toBe('batch-1');
    expect((init.headers as Record<string, string>)['content-type']).toBe(
      'application/octet-stream'
    );
    expect(new Uint8Array(init.body as ArrayBuffer)).toEqual(bytes);
  });

  it('maps a non-2xx response to a typed op error', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { type: 'quota_exceeded', message: 'full' } }), {
        status: 429,
      })
    );

    const result = await sbWriteFile(TARGET, { filename: 'x.md' }, new Uint8Array([1]));

    expect(result).toEqual({
      ok: false,
      err: { kind: 'op', type: 'quota_exceeded', message: 'full', status: 429 },
    });
  });
});

describe('clientFailure', () => {
  it('maps unconfigured and unreachable without an op type', () => {
    expect(clientFailure({ kind: 'unconfigured' }).status).toBe(503);
    expect(clientFailure({ kind: 'unreachable', message: 'x' }).status).toBe(502);
  });

  it.each([
    ['not_found', 404],
    ['blocked_url', 400],
    ['too_large', 413],
    ['quota_exceeded', 429],
    ['fetch_failed', 502],
    ['bad_filename', 400],
  ])('maps op type %s to status %d', (type, status) => {
    const result = clientFailure({ kind: 'op', type, message: undefined, status: 999 });
    expect(result.status).toBe(status);
  });

  it('falls back to the worker-reported status and message for an unrecognized type', () => {
    const result = clientFailure({ kind: 'op', type: 'weird', message: 'huh', status: 418 });
    expect(result).toEqual({ status: 418, message: 'huh' });
  });
});

describe('browser verbs', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  const PAGE = {
    url: 'https://example.com/',
    title: 'Example',
    snapshot: 'Page: Example',
    truncated: false,
  };

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('posts each verb to /v1/browser/<op> with the target and arguments', async () => {
    const {
      sbBrowserNavigate,
      sbBrowserSnapshot,
      sbBrowserClick,
      sbBrowserType,
      sbBrowserSelect,
      sbBrowserPress,
      sbBrowserBack,
      sbBrowserClose,
    } = await import('./index');
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));

    expect(await sbBrowserNavigate(TARGET, { url: 'https://example.com/', maxChars: 500 })).toEqual(
      { ok: true, val: PAGE }
    );
    await sbBrowserSnapshot(TARGET);
    await sbBrowserClick(TARGET, { ref: 'e1' });
    await sbBrowserType(TARGET, { ref: 'e2', text: 'hi', submit: true });
    await sbBrowserSelect(TARGET, { ref: 'e3', values: ['Blue'] });
    await sbBrowserPress(TARGET, { key: 'Escape' });
    await sbBrowserBack(TARGET);

    const calls = fetchSpy.mock.calls.map(([url, init]) => [
      String(url),
      JSON.parse(String(init?.body)),
    ]);
    expect(calls).toEqual([
      [
        'http://sandbox.internal:8092/v1/browser/navigate',
        { ...TARGET, url: 'https://example.com/', maxChars: 500 },
      ],
      ['http://sandbox.internal:8092/v1/browser/snapshot', TARGET],
      ['http://sandbox.internal:8092/v1/browser/click', { ...TARGET, ref: 'e1' }],
      [
        'http://sandbox.internal:8092/v1/browser/type',
        { ...TARGET, ref: 'e2', text: 'hi', submit: true },
      ],
      [
        'http://sandbox.internal:8092/v1/browser/select',
        { ...TARGET, ref: 'e3', values: ['Blue'] },
      ],
      ['http://sandbox.internal:8092/v1/browser/press', { ...TARGET, key: 'Escape' }],
      ['http://sandbox.internal:8092/v1/browser/back', TARGET],
    ]);
    expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: 'Bearer test-key',
    });

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ closed: true }), { status: 200 }));
    expect(await sbBrowserClose(TARGET)).toEqual({ ok: true, val: { closed: true } });
  });

  it('parses a screenshot as a staged file plus where the page was', async () => {
    const { sbBrowserScreenshot } = await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ file: WIRE_FILE, url: 'https://example.com/', title: 'Example' }),
        { status: 200 }
      )
    );
    const result = await sbBrowserScreenshot(TARGET, { fullPage: true, filename: 'home.png' });
    expect(result).toEqual({
      ok: true,
      val: { file: WIRE_FILE, url: 'https://example.com/', title: 'Example' },
    });
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      fullPage: true,
      filename: 'home.png',
    });
  });

  it('reads status, and treats a page without a snapshot as malformed', async () => {
    const { sbBrowserStatus, sbBrowserSnapshot } = await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ enabled: true, sessions: 3 }), { status: 200 })
    );
    expect(await sbBrowserStatus()).toEqual({ ok: true, val: { enabled: true, sessions: 3 } });
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://x' }), { status: 200 })
    );
    const result = await sbBrowserSnapshot(TARGET);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.err.kind).toBe('unreachable');
  });

  it('carries the worker error tag and message through clientFailure', async () => {
    const { sbBrowserClick } = await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { type: 'bad_ref', message: 'No element carries ref e9' } }),
        { status: 400 }
      )
    );
    const result = await sbBrowserClick(TARGET, { ref: 'e9' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(clientFailure(result.err)).toEqual({
        status: 400,
        message: 'No element carries ref e9',
      });
    }
    expect(
      clientFailure({ kind: 'op', type: 'no_session', message: undefined, status: 409 })
    ).toEqual({
      status: 409,
      message: 'No page is open — open one with sandbox_browser_navigate first.',
    });
    expect(
      clientFailure({ kind: 'op', type: 'browser_unavailable', message: undefined, status: 503 })
        .status
    ).toBe(503);
  });
});

describe('sbBrowserRun / sbBrowserScroll', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  const PAGE = {
    url: 'https://example.com/',
    title: 'Example',
    snapshot: 'Page: Example',
    truncated: false,
  };

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('posts the steps and parses a full or partial run', async () => {
    const { sbBrowserRun } = await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ completed: 2, page: PAGE, failed: null }), { status: 200 })
    );
    const steps = [{ kind: 'type' as const, ref: 'e1', text: 'a' }, { kind: 'back' as const }];
    expect(await sbBrowserRun(TARGET, { steps, maxChars: 500 })).toEqual({
      ok: true,
      val: { completed: 2, page: PAGE, failed: null },
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe('http://sandbox.internal:8092/v1/browser/run');
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      steps,
      maxChars: 500,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          completed: 1,
          page: null,
          failed: { index: 1, kind: 'click', type: 'bad_ref', message: 'stale' },
        }),
        { status: 200 }
      )
    );
    expect(await sbBrowserRun(TARGET, { steps })).toEqual({
      ok: true,
      val: {
        completed: 1,
        page: null,
        failed: { index: 1, kind: 'click', type: 'bad_ref', message: 'stale' },
      },
    });

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ page: PAGE }), { status: 200 }));
    const malformed = await sbBrowserRun(TARGET, { steps });
    expect(malformed.ok).toBe(false);
  });

  it('posts scroll fields', async () => {
    const { sbBrowserScroll } = await import('./index');
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify(PAGE), { status: 200 }));
    expect(await sbBrowserScroll(TARGET, { direction: 'up', amount: 200 })).toEqual({
      ok: true,
      val: PAGE,
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      'http://sandbox.internal:8092/v1/browser/scroll'
    );
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      direction: 'up',
      amount: 200,
    });
  });
});

describe('secrets', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  const SECRET = {
    id: 'secret-1',
    name: 'vendor-portal',
    fields: ['username', 'password'],
    hosts: ['portal.vendor.com'],
    createdAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-02-01T00:00:00.000Z',
    lastUsedAt: null,
    unlockedUntil: '2026-01-01T08:00:00.000Z',
  };

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('creates, lists, unlocks, locks and revokes through /v1/secrets/*', async () => {
    const { sbSecretCreate, sbSecretsList, sbSecretUnlock, sbSecretLock, sbSecretRevoke } =
      await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ secret: SECRET, passphrase: 'abcde-fghjk-mnpqr-stuvw-xyz23' }),
        { status: 200 }
      )
    );
    expect(
      await sbSecretCreate(TARGET, {
        name: 'vendor-portal',
        fields: { password: 'x' },
        hosts: ['portal.vendor.com'],
        unlockMs: 1000,
      })
    ).toEqual({
      ok: true,
      val: { secret: SECRET, passphrase: 'abcde-fghjk-mnpqr-stuvw-xyz23' },
    });
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      'http://sandbox.internal:8092/v1/secrets/create'
    );
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      name: 'vendor-portal',
      fields: { password: 'x' },
      hosts: ['portal.vendor.com'],
      unlockMs: 1000,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ secrets: [SECRET] }), { status: 200 })
    );
    expect(await sbSecretsList(TARGET)).toEqual({ ok: true, val: [SECRET] });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ secret: SECRET }), { status: 200 })
    );
    expect(await sbSecretUnlock(TARGET, { id: 'secret-1', passphrase: 'p'.repeat(12) })).toEqual({
      ok: true,
      val: SECRET,
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ secret: { ...SECRET, unlockedUntil: null } }), { status: 200 })
    );
    const locked = await sbSecretLock(TARGET, 'secret-1');
    expect(locked.ok && locked.val.unlockedUntil).toBeNull();

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ revoked: true, id: 'secret-1', name: 'vendor-portal' }), {
        status: 200,
      })
    );
    expect(await sbSecretRevoke(TARGET, 'secret-1')).toEqual({
      ok: true,
      val: { id: 'secret-1', name: 'vendor-portal' },
    });
  });

  it('phrases the secret error tags', () => {
    expect(
      clientFailure({ kind: 'op', type: 'bad_passphrase', message: undefined, status: 403 })
    ).toEqual({
      status: 403,
      message: 'That passphrase does not open this secret.',
    });
    expect(
      clientFailure({ kind: 'op', type: 'secret_unavailable', message: 'locked', status: 403 })
    ).toEqual({
      status: 403,
      message: 'locked',
    });
    expect(
      clientFailure({ kind: 'op', type: 'secret_exists', message: undefined, status: 409 }).status
    ).toBe(409);
    expect(
      clientFailure({ kind: 'op', type: 'secret_limit', message: undefined, status: 429 }).status
    ).toBe(429);
  });

  it('posts a secret reference on a type call, never a value', async () => {
    const { sbBrowserType } = await import('./index');
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ url: 'https://x', title: '', snapshot: 'Page', truncated: false }),
        { status: 200 }
      )
    );
    await sbBrowserType(TARGET, {
      ref: 'e1',
      secret: { name: 'vendor-portal', field: 'password' },
      submit: true,
    });
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      ref: 'e1',
      secret: { name: 'vendor-portal', field: 'password' },
      submit: true,
    });
  });
});

describe('sandboxBrowserEnabled', () => {
  afterEach(() => resetSandboxCapabilitiesForTests());

  it('needs the worker configured, the org switch on, and a worker that has a browser', async () => {
    orgWith({ sandboxBrowserEnabled: true });
    const spy = workerCan({ browser: true });
    expect(await sandboxBrowserEnabled()).toBe(true);
    orgWith({ sandboxBrowserEnabled: false });
    expect(await sandboxBrowserEnabled()).toBe(false);
    spy.mockRestore();
    resetSandboxCapabilitiesForTests();
    orgWith({ sandboxBrowserEnabled: true });
    const without = workerCan({ browser: false });
    expect(await sandboxBrowserEnabled()).toBe(false);
    without.mockRestore();
    delete process.env.SANDBOX_WORKER_URL;
    expect(await sandboxBrowserEnabled()).toBe(false);
  });

  it('opens nothing when the org settings cannot be read', async () => {
    getOrgSettings.mockResolvedValue({ ok: false, err: 'DB_ERROR' });
    expect(await sandboxFeatures()).toEqual({
      browser: false,
      charts: false,
      workspaces: false,
      services: false,
      scripts: false,
      scriptsNetworkShared: false,
      toolScripts: false,
    });
  });

  it('offers tool scripts wherever the worker says it runs them: they are built in, with no switch', async () => {
    // Every switch off: nothing else of the sandbox is served, these are.
    orgWith({});
    const able = workerCan({ toolScripts: 'isolated' });
    expect((await sandboxFeatures()).toolScripts).toBe(true);
    able.mockRestore();
    resetSandboxCapabilitiesForTests();
    // A worker that cannot cut a run off from its network: only for an
    // organization that accepted that.
    const shared = workerCan({ toolScripts: 'network_only' });
    expect((await sandboxFeatures()).toolScripts).toBe(false);
    shared.mockRestore();
    resetSandboxCapabilitiesForTests();
    orgWith({ sandboxScriptsAllowNetwork: true });
    const accepted = workerCan({ toolScripts: 'network_only' });
    expect((await sandboxFeatures()).toolScripts).toBe(true);
    accepted.mockRestore();
    resetSandboxCapabilitiesForTests();
    orgWith({});
    // A worker from before tool scripts says nothing about them.
    const older = workerCan({ scripts: 'isolated' });
    expect((await sandboxFeatures()).toolScripts).toBe(false);
    older.mockRestore();
  });
});

describe('sbWorkspaceGitShow', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('POSTs the hash to workspaces/git-show and reads the commit, its state and its files back', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          branch: 'feat/x',
          commit: {
            sha: 'a'.repeat(40),
            shortSha: 'aaaaaaa',
            subject: 'Fix the login timeout',
            body: 'The session cookie expired before the token refresh fired.',
            author: 'Ada',
            date: '2026-09-01T10:00:00+00:00',
            parents: ['b'.repeat(40)],
          },
          pushed: true,
          inHead: true,
          diff: 'diff --git a/x b/x\n',
          files: [{ path: 'x', added: 1, deleted: 2, status: 'modified' }],
          truncated: false,
        }),
        { status: 200 }
      )
    );

    const result = await sbWorkspaceGitShow(TARGET, { id: 'ws-1', commit: 'aaaaaaa', context: 5 });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://sandbox.internal:8092/v1/workspaces/git-show',
      expect.objectContaining({ method: 'POST' })
    );
    const request = fetchSpy.mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toEqual({
      ...TARGET,
      id: 'ws-1',
      commit: 'aaaaaaa',
      context: 5,
    });
    expect(result).toEqual({
      ok: true,
      val: {
        branch: 'feat/x',
        commit: {
          sha: 'a'.repeat(40),
          shortSha: 'aaaaaaa',
          subject: 'Fix the login timeout',
          body: 'The session cookie expired before the token refresh fired.',
          author: 'Ada',
          date: '2026-09-01T10:00:00+00:00',
          parents: ['b'.repeat(40)],
        },
        pushed: true,
        inHead: true,
        diff: 'diff --git a/x b/x\n',
        files: [{ path: 'x', added: 1, deleted: 2, status: 'modified' }],
        truncated: false,
      },
    });
  });

  it('answers unreachable when the commit is missing from the answer', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ branch: 'main', files: [] }), { status: 200 })
      );
    const result = await sbWorkspaceGitShow(TARGET, { id: 'ws-1', commit: 'aaaaaaa' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.err.kind).toBe('unreachable');
  });
});

describe('language server calls', () => {
  const { sbLspLanguages, sbLspOpen, sbLspSend, sbLspClose, sbLspEvents } =
    jest.requireActual<typeof import('./index')>('./index');

  it('lists the servers a worker has, in shape', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ languages: ['typescript', 3, 'go'] }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await sbLspLanguages(TARGET)).toEqual({ ok: true, val: ['typescript', 'go'] });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://sandbox.internal:8092/v1/workspaces/lsp/languages');
    expect(JSON.parse(init.body as string)).toEqual(TARGET);
  });

  it('opens a session and keeps the capabilities verbatim', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'sess-1',
            server: 'typescript',
            workspaceId: 'ws-1',
            rootUri: 'file:///w/ws-1',
            capabilities: { hoverProvider: true },
            serverInfo: { name: 'ts' },
            reused: true,
          }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    const opened = await sbLspOpen(TARGET, { id: 'ws-1', server: 'typescript', clientId: 'ed' });
    expect(opened).toEqual({
      ok: true,
      val: {
        id: 'sess-1',
        server: 'typescript',
        workspaceId: 'ws-1',
        rootUri: 'file:///w/ws-1',
        capabilities: { hoverProvider: true },
        serverInfo: { name: 'ts' },
        reused: true,
      },
    });
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ nope: 1 }), { status: 200 })
    ) as unknown as typeof fetch;
    const malformedOpen = await sbLspOpen(TARGET, {
      id: 'ws-1',
      server: 'typescript',
      clientId: 'ed',
    });
    expect(malformedOpen.ok).toBe(false);
  });

  it('sends, closes, and maps a refusal to its tag', async () => {
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ sent: true }), { status: 202 })
    ) as unknown as typeof fetch;
    expect(
      await sbLspSend(TARGET, { session: 's', message: { jsonrpc: '2.0', method: 'x' } })
    ).toEqual({ ok: true, val: undefined });
    global.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ error: { type: 'bad_message', message: 'outside' } }), {
          status: 400,
        })
    ) as unknown as typeof fetch;
    const refused = await sbLspSend(TARGET, { session: 's', message: {} });
    expect(refused).toEqual({
      ok: false,
      err: { kind: 'op', type: 'bad_message', message: 'outside', status: 400 },
    });
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ closed: true }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await sbLspClose(TARGET, { session: 's' })).toEqual({ ok: true, val: true });
  });

  it('hands the events stream over as it is, and is unconfigured without the worker', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {}\n\n'));
        controller.close();
      },
    });
    global.fetch = jest.fn(
      async () => new Response(body, { status: 200 })
    ) as unknown as typeof fetch;
    const events = await sbLspEvents(TARGET, { session: 's' }, new AbortController().signal);
    expect(events.ok).toBe(true);
    if (events.ok) expect(await new Response(events.val).text()).toBe('data: {}\n\n');
    delete process.env.SANDBOX_WORKER_URL;
    expect(await sbLspEvents(TARGET, { session: 's' }, new AbortController().signal)).toEqual({
      ok: false,
      err: { kind: 'unconfigured' },
    });
  });
});

describe('sandboxChartsEnabled', () => {
  afterEach(() => resetSandboxCapabilitiesForTests());

  it('needs the worker configured AND the org switch on; services need workspaces too', async () => {
    orgWith({
      sandboxChartsEnabled: true,
      sandboxWorkspacesEnabled: false,
      sandboxServicesEnabled: true,
    });
    const spy = workerCan(null);
    expect(await sandboxChartsEnabled()).toBe(true);
    const features = await sandboxFeatures();
    expect(features.workspaces).toBe(false);
    expect(features.services).toBe(false);
    spy.mockRestore();
    delete process.env.SANDBOX_WORKER_URL;
    expect(await sandboxChartsEnabled()).toBe(false);
  });
});

describe('sbChartRender', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('posts the request to charts/render and reads the bytes, type and size back', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'x-chart-width': '132',
          'x-chart-height': '82',
          'x-chart-diagram': encodeURIComponent('flowchart-v2'),
        },
      })
    );
    const result = await sbChartRender(TARGET, { source: 'pie', format: 'png', scale: 2 });
    if (!result.ok) throw new Error('expected success');
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://sandbox.internal:8092/v1/charts/render',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ...TARGET, source: 'pie', format: 'png', scale: 2 }),
      })
    );
    expect(Array.from(result.val.bytes)).toEqual([1, 2, 3]);
    expect(result.val).toMatchObject({
      mediaType: 'image/png',
      width: 132,
      height: 82,
      diagramType: 'flowchart-v2',
    });
  });

  it('maps a worker refusal to a typed op error with its message', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ error: { type: 'invalid_diagram', message: 'Parse error on line 2' } }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        )
      );
    const result = await sbChartRender(TARGET, { source: 'pie' });
    expect(result).toEqual({
      ok: false,
      err: { kind: 'op', type: 'invalid_diagram', message: 'Parse error on line 2', status: 400 },
    });
  });
});

describe('sbChartStage', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('posts to charts/stage and reads the file and its size back', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          file: { ...WIRE_FILE, filename: 'chart.png', contentType: 'image/png' },
          width: 132,
          height: 82,
          diagramType: 'pie',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const result = await sbChartStage(TARGET, { source: 'pie', filename: 'chart.png' });
    if (!result.ok) throw new Error('expected success');
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://sandbox.internal:8092/v1/charts/stage',
      expect.objectContaining({ method: 'POST' })
    );
    expect(result.val.file.filename).toBe('chart.png');
    expect(result.val).toMatchObject({ width: 132, height: 82, diagramType: 'pie' });
  });

  it('refuses a body without a file as malformed', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ width: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const result = await sbChartStage(TARGET, { source: 'pie' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.err.kind).toBe('unreachable');
  });
});

describe('the rest of git', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('reads the log as records and refuses a malformed entry', async () => {
    const entry = {
      sha: 'a'.repeat(40),
      shortSha: 'aaaaaaa',
      subject: 'Fix it',
      author: 'Ada',
      email: 'ada@x',
      date: '2026-09-01T10:00:00+00:00',
      refs: ['main'],
      parents: ['b'.repeat(40)],
    };
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ branch: 'main', commits: [entry], truncated: true }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ branch: 'main', commits: [{ subject: 'no sha' }] }))
      );
    const result = await sbWorkspaceGitLog(TARGET, { id: 'ws-1', ref: 'main..HEAD', max: 5 });
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      ...TARGET,
      id: 'ws-1',
      ref: 'main..HEAD',
      max: 5,
    });
    expect(result).toEqual({
      ok: true,
      val: { branch: 'main', commits: [entry], truncated: true },
    });
    expect((await sbWorkspaceGitLog(TARGET, { id: 'ws-1' })).ok).toBe(false);
  });

  it('reads a rebase that stopped on conflicts, and a status that names them', async () => {
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            branch: 'topic',
            completed: false,
            inProgress: 'rebase',
            conflicts: ['shared.txt'],
            output: 'CONFLICT (content)',
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            branch: 'topic',
            status: 'UU shared.txt',
            inProgress: 'rebase',
            conflicts: ['shared.txt'],
          })
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ branch: 'main', status: '' })));
    const rebased = await sbWorkspaceGitRebase(TARGET, {
      id: 'ws-1',
      action: 'start',
      onto: 'main',
    });
    expect(rebased).toEqual({
      ok: true,
      val: {
        branch: 'topic',
        completed: false,
        inProgress: 'rebase',
        conflicts: ['shared.txt'],
        output: 'CONFLICT (content)',
      },
    });
    const status = await sbWorkspaceGitStatus(TARGET, { id: 'ws-1' });
    expect(status.ok && status.val.inProgress).toBe('rebase');
    expect(status.ok && status.val.conflicts).toEqual(['shared.txt']);
    // An older worker says nothing about operations: none in progress.
    const older = await sbWorkspaceGitStatus(TARGET, { id: 'ws-1' });
    expect(older.ok && older.val.inProgress).toBeNull();
    expect(older.ok && older.val.conflicts).toEqual([]);
  });

  it('carries forceWithLease on a push and reads whether it was forced', async () => {
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          branch: 'topic',
          remoteBranch: 'topic',
          forced: true,
          output: 'forced update',
        })
      )
    );
    const proxy = { base: 'http://delegate/git/t/', insteadOf: 'https://github.com/' };
    const pushed = await sbWorkspaceGitPush(TARGET, {
      id: 'ws-1',
      gitProxy: proxy,
      forceWithLease: true,
    });
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)).forceWithLease).toBe(true);
    expect(pushed).toEqual({
      ok: true,
      val: { branch: 'topic', remoteBranch: 'topic', forced: true, output: 'forced update' },
    });
  });

  it('phrases the new refusals', () => {
    expect(
      clientFailure({ kind: 'op', type: 'git_in_progress', message: undefined, status: 409 }).status
    ).toBe(409);
    expect(
      clientFailure({ kind: 'op', type: 'port_in_use', message: undefined, status: 409 }).status
    ).toBe(409);
    expect(
      clientFailure({ kind: 'op', type: 'preview_unreachable', message: undefined, status: 502 })
        .status
    ).toBe(502);
  });
});

describe('what a checkout’s status says has changed', () => {
  const { sbWorkspaceGitStatus, workingTreeChanges } =
    jest.requireActual<typeof import('./index')>('./index');

  it('a clean tree has no changes, though git’s status always names the branch', () => {
    expect(workingTreeChanges('## main...origin/main')).toBe('');
    expect(workingTreeChanges('## main\n')).toBe('');
    expect(workingTreeChanges('## HEAD (no branch)')).toBe('');
    expect(workingTreeChanges('')).toBe('');
  });

  it('changed files are the lines after it, as git printed them', () => {
    expect(workingTreeChanges('## main...origin/main [ahead 1]\n M src/a.ts\n?? notes.md\n')).toBe(
      ' M src/a.ts\n?? notes.md'
    );
    // A status with no branch line (an older worker) is all changes.
    expect(workingTreeChanges(' M src/a.ts')).toBe(' M src/a.ts');
  });

  it('the status call hands back both the text and the changes', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ branch: 'main', status: '## main...origin/main\n' }), {
          status: 200,
        })
    ) as unknown as typeof fetch;
    expect(await sbWorkspaceGitStatus(TARGET, { id: 'ws-1' })).toMatchObject({
      ok: true,
      val: { branch: 'main', status: '## main...origin/main\n', changes: '' },
    });
  });
});

describe('previews', () => {
  let fetchSpy: jest.SpiedFunction<typeof fetch>;

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it('starts one with its named ports and where each is served, and reads which listen', async () => {
    const preview = {
      id: 'p1',
      name: 'web',
      workspaceId: 'ws-1',
      command: 'pnpm dev',
      ports: [
        {
          name: 'app',
          port: 10000,
          token: null,
          url: 'https://app.example/api/code/spaces/p1/previews/web/app/',
          basePath: null,
        },
        {
          name: 'api',
          port: 10001,
          token: 't'.repeat(43),
          url: `https://app.example/api/code/preview/${'t'.repeat(43)}/`,
          basePath: null,
        },
      ],
      status: 'running',
      exitCode: null,
      signal: null,
      startedAt: '2026-09-01T10:00:00.000Z',
      lastUsedAt: '2026-09-01T10:00:00.000Z',
      expiresAt: '2026-09-01T14:00:00.000Z',
    };
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ preview, listening: ['app'], logs: 'ready' }), {
        status: 201,
      })
    );
    const started = await sbPreviewStart(TARGET, {
      id: 'ws-1',
      name: 'web',
      command: 'pnpm dev',
      ports: [
        { name: 'app', url: preview.ports[0]!.url },
        { name: 'api', url: preview.ports[1]!.url, token: 't'.repeat(43) },
      ],
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://sandbox.internal:8092/v1/previews/start',
      expect.objectContaining({ method: 'POST' })
    );
    expect(started).toEqual({
      ok: true,
      val: {
        preview: {
          ...preview,
          port: 10000,
          token: null,
          url: 'https://app.example/api/code/spaces/p1/previews/web/app/',
        },
        listening: ['app'],
        logs: 'ready',
      },
    });
  });

  it('names the worker proxy path for a member, a named port and a share token, and nothing when unconfigured', async () => {
    expect(
      await sbPreviewProxyTarget({ subject: 'code-space:p1', name: 'web' }, '/a/b?x=1')
    ).toEqual({
      url: 'http://sandbox.internal:8092/v1/previews/proxy/web/a/b?x=1',
      headers: { authorization: 'Bearer test-key', 'x-sandbox-subject': 'code-space:p1' },
    });
    expect(
      await sbPreviewProxyTarget({ subject: 'code-space:p1', name: 'web', port: 'api' }, 'x')
    ).toEqual({
      url: 'http://sandbox.internal:8092/v1/previews/port/web/api/x',
      headers: { authorization: 'Bearer test-key', 'x-sandbox-subject': 'code-space:p1' },
    });
    expect(await sbPreviewProxyTarget({ token: 't'.repeat(43) }, '')).toEqual({
      url: `http://sandbox.internal:8092/v1/previews/public/${'t'.repeat(43)}/`,
      headers: { authorization: 'Bearer test-key' },
    });
    // An address that ended at the prefix, no slash after it, is asked for as that.
    expect(
      (await sbPreviewProxyTarget({ token: 't'.repeat(43) }, '?x=1', { bare: true }))?.url
    ).toBe(`http://sandbox.internal:8092/v1/previews/public/${'t'.repeat(43)}?x=1`);
    expect(
      (await sbPreviewProxyTarget({ subject: 'code-space:p1', name: 'web' }, '', { bare: true }))
        ?.url
    ).toBe('http://sandbox.internal:8092/v1/previews/proxy/web');
    delete process.env.SANDBOX_WORKER_URL;
    expect(await sbPreviewProxyTarget({ token: 't'.repeat(43) }, '')).toBeNull();
  });

  describe('with several instances registered', () => {
    const { resetPreviewTokenHoldersForTests, resetSandboxRoutingForTests } =
      jest.requireActual<typeof import('./index')>('./index');
    const A = 'http://10.0.0.1:8092';
    const B = 'http://10.0.0.2:8092';
    const TOKEN = 't'.repeat(43);

    beforeEach(async () => {
      resetPreviewTokenHoldersForTests();
      resetSandboxRoutingForTests();
      const now = new Date();
      const store = db.store;
      for (const [id, address] of [
        ['sandbox-a', A],
        ['sandbox-b', B],
      ]) {
        await store.sandboxInstances.heartbeat({
          id,
          address,
          startedAt: now,
          at: now,
        });
      }
    });

    it('a member’s preview is reached on the instance the caller is assigned to', async () => {
      // Both instances answer their health check from here.
      global.fetch = jest.fn(
        async () => new Response('{"ok":true}', { status: 200 })
      ) as unknown as typeof fetch;
      const first = await sbPreviewProxyTarget({ subject: 'code-space:p1', name: 'web' }, 'x');
      const again = await sbPreviewProxyTarget({ subject: 'code-space:p1', name: 'web' }, 'y');
      expect([`${A}/v1/previews/proxy/web/x`, `${B}/v1/previews/proxy/web/x`]).toContain(
        first?.url
      );
      expect(again?.url.slice(0, A.length)).toBe(first?.url.slice(0, A.length));
    });

    it('a call that names a route goes by that assignment, not its subject’s, and the worker is never told the route', async () => {
      const calls: { url: string; body: string }[] = [];
      global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/health')) return new Response('{"ok":true}', { status: 200 });
        calls.push({ url, body: String(init?.body ?? '') });
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }) as unknown as typeof fetch;
      const store = db.store;
      // The owner is served by one instance, their agent by the other.
      const now = new Date();
      await store.sandboxInstances.assign({
        subject: 'ann',
        instanceId: 'sandbox-a',
        replacing: null,
        at: now,
      });
      await store.sandboxInstances.assign({
        subject: 'agent:agent-7',
        instanceId: 'sandbox-b',
        replacing: null,
        at: now,
      });
      await sbListFiles({ subject: 'ann' });
      await sbListFiles({ subject: 'ann', route: 'agent:agent-7' });
      expect(calls.map((call) => call.url)).toEqual([`${A}/v1/list`, `${B}/v1/list`]);
      // Whose call it is does not change: the owner's, both times.
      expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ subject: 'ann' });
      expect(calls[1]?.body).not.toContain('route');
      // The agent has an assignment of its own; the owner's is untouched.
      expect((await store.sandboxInstances.assignment('ann'))?.instanceId).toBe('sandbox-a');
    });

    it('a bot with no assignment yet is given one of its own on its first call', async () => {
      global.fetch = jest.fn(
        async () => new Response(JSON.stringify({ ok: true, files: [] }), { status: 200 })
      ) as unknown as typeof fetch;
      const store = db.store;
      await sbListFiles({ subject: 'ann', route: 'agent:agent-9' });
      expect(await store.sandboxInstances.assignment('agent:agent-9')).not.toBeNull();
      expect(await store.sandboxInstances.assignment('ann')).toBeNull();
    });

    it('a share link, which names no caller, goes to the instance that says the token is its own', async () => {
      const asked: string[] = [];
      global.fetch = jest.fn(async (url: string) => {
        if (url.endsWith('/health')) return new Response('{"ok":true}', { status: 200 });
        asked.push(url);
        return new Response(JSON.stringify({ held: url.startsWith(B) }), { status: 200 });
      }) as unknown as typeof fetch;
      expect((await sbPreviewProxyTarget({ token: TOKEN }, 'a'))?.url).toBe(
        `${B}/v1/previews/public/${TOKEN}/a`
      );
      expect(asked.sort()).toEqual([
        `${A}/v1/previews/holds-token`,
        `${B}/v1/previews/holds-token`,
      ]);
      // Remembered: the page's next requests do not ask again.
      await sbPreviewProxyTarget({ token: TOKEN }, 'b');
      expect(asked).toHaveLength(2);
    });

    it('a share link’s later requests carry the key of the sandbox that holds it, not the first one’s', async () => {
      process.env.SANDBOX_ORCHESTRATOR_URL = 'http://orchestrator.internal:8093';
      process.env.SANDBOX_ORCHESTRATOR_API_KEY = 'orchestrator-key';
      try {
        global.fetch = jest.fn(async (url: string) => {
          if (url === 'http://orchestrator.internal:8093/v1/list') {
            return new Response(
              JSON.stringify({
                sandboxes: [
                  { url: A, key: 'key-a' },
                  {
                    url: B,
                    key: 'key-b',
                    headers: { Authorization: 'Bearer ingress-token', 'x-sandbox-key': 'key-b' },
                  },
                ],
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ held: url.startsWith(B) }), { status: 200 });
        }) as unknown as typeof fetch;
        const own = { authorization: 'Bearer ingress-token', 'x-sandbox-key': 'key-b' };
        expect(await sbPreviewProxyTarget({ token: TOKEN }, 'setup')).toEqual({
          url: `${B}/v1/previews/public/${TOKEN}/setup`,
          headers: own,
        });
        expect(await sbPreviewProxyTarget({ token: TOKEN }, 'api/health')).toEqual({
          url: `${B}/v1/previews/public/${TOKEN}/api/health`,
          headers: own,
        });
      } finally {
        delete process.env.SANDBOX_ORCHESTRATOR_URL;
        delete process.env.SANDBOX_ORCHESTRATOR_API_KEY;
      }
    });

    it('a token nobody holds still has somewhere to go, to be told so', async () => {
      global.fetch = jest.fn(
        async () => new Response(JSON.stringify({ held: false }), { status: 200 })
      ) as unknown as typeof fetch;
      expect((await sbPreviewProxyTarget({ token: TOKEN }, ''))?.url).toBe(
        `${A}/v1/previews/public/${TOKEN}/`
      );
    });
  });
});

describe('notebook kernels', () => {
  const { sbKernelExecute, sbKernelStatus, sbKernelInterrupt, sbKernelClose } =
    jest.requireActual<typeof import('./index')>('./index');
  const NOTEBOOK = { id: 'ws-1', path: 'notebooks/revenue.ipynb' };

  it('runs a cell and hands back the outputs as the worker gave them', async () => {
    const outputs = [{ output_type: 'stream', name: 'stdout', text: 'hi\n' }];
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            kernel: { engine: 'kernel', python: '3.12.1', instance: 'sandbox-2' },
            started: true,
            previous: 'idle',
            workerUptimeMs: 90_000,
            outputs,
            executionCount: 4,
            succeeded: true,
            timedOut: false,
          }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    expect(
      await sbKernelExecute(TARGET, { ...NOTEBOOK, code: 'print("hi")', timeoutMs: 5_000 })
    ).toEqual({
      ok: true,
      val: {
        kernel: { engine: 'kernel', python: '3.12.1', instance: 'sandbox-2' },
        started: true,
        previous: 'idle',
        workerUptimeMs: 90_000,
        outputs,
        executionCount: 4,
        succeeded: true,
        timedOut: false,
      },
    });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://sandbox.internal:8092/v1/workspaces/kernel/execute');
    expect(JSON.parse(init.body as string)).toEqual({
      ...TARGET,
      ...NOTEBOOK,
      code: 'print("hi")',
      timeoutMs: 5_000,
    });
  });

  it('a kernel that died is the worker’s refusal, with its status', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { type: 'kernel_died', message: 'The notebook kernel ended.' } }),
          { status: 410 }
        )
    ) as unknown as typeof fetch;
    expect(await sbKernelExecute(TARGET, { ...NOTEBOOK, code: 'x' })).toEqual({
      ok: false,
      err: { kind: 'op', type: 'kernel_died', message: 'The notebook kernel ended.', status: 410 },
    });
  });

  it('a refusal that arrives as a body — the answer had begun before the cell ended — is still a refusal, with its status', async () => {
    global.fetch = jest.fn(
      async () =>
        // Kept alive with spaces while the cell ran, then what happened.
        new Response(
          '   ' +
            JSON.stringify({
              error: { type: 'kernel_died', status: 410, message: 'The notebook kernel ended.' },
            }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    expect(await sbKernelExecute(TARGET, { ...NOTEBOOK, code: 'x' })).toEqual({
      ok: false,
      err: { kind: 'op', type: 'kernel_died', message: 'The notebook kernel ended.', status: 410 },
    });
  });

  it('a run kept alive with spaces before its answer reads as the run', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(
          '      ' +
            JSON.stringify({
              kernel: { engine: 'builtin', python: '3.11.2', instance: 'sandbox-1' },
              started: false,
              outputs: [],
              executionCount: 2,
              succeeded: true,
            }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    expect(await sbKernelExecute(TARGET, { ...NOTEBOOK, code: 'x' })).toMatchObject({
      ok: true,
      val: { executionCount: 2, kernel: { instance: 'sandbox-1' } },
    });
  });

  it('an answer without a kernel or outputs is not taken for a run', async () => {
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ outputs: 'x' }), { status: 200 })
    ) as unknown as typeof fetch;
    expect((await sbKernelExecute(TARGET, { ...NOTEBOOK, code: 'x' })).ok).toBe(false);
  });

  it('status, interrupt and close say what the worker said', async () => {
    global.fetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ running: true, kernel: { engine: 'builtin', python: '3.11.2' } }),
          { status: 200 }
        )
    ) as unknown as typeof fetch;
    expect(await sbKernelStatus(TARGET, NOTEBOOK)).toEqual({
      ok: true,
      // A worker that does not name itself leaves the instance blank.
      val: { engine: 'builtin', python: '3.11.2', instance: '' },
    });
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ running: false, kernel: null }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await sbKernelStatus(TARGET, NOTEBOOK)).toEqual({ ok: true, val: null });
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ interrupted: true }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await sbKernelInterrupt(TARGET, NOTEBOOK)).toEqual({ ok: true, val: true });
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ closed: false }), { status: 200 })
    ) as unknown as typeof fetch;
    expect(await sbKernelClose(TARGET, NOTEBOOK)).toEqual({ ok: true, val: false });
    const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string];
    expect(url).toBe('http://sandbox.internal:8092/v1/workspaces/kernel/close');
  });
});
