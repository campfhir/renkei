/* eslint-disable @typescript-eslint/consistent-type-assertions, @typescript-eslint/no-explicit-any */
/**
 * The script verb over the wire: closed when not enabled, the body
 * checked before the runner is asked, a refusal mapped to its status,
 * and a run's outcome answered in the wire shape. The runner is scripted;
 * the HTTP seam is the subject.
 */

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSandboxServer } from './server';
import { ALL_ORG_FEATURES } from './features';
import { ScriptRunError, type ScriptRunner } from './scripts';

const API_KEY = 'test-worker-key';
const TARGET = { subject: 'alice' };
const FILE_ID = '11111111-1111-4111-8111-111111111111';

const run = jest.fn();
const runner = { run } as unknown as ScriptRunner;

let enabledServer: Server;
let disabledServer: Server;
let unavailableServer: Server;
let enabledBase: string;
let disabledBase: string;
let unavailableBase: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function post(base: string, op: string, body: unknown) {
  const response = await fetch(`${base}/v1/${op}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, any> };
}

beforeAll(async () => {
  enabledServer = createSandboxServer({
    apiKeys: [API_KEY],
    scripts: runner,
    scriptsNetworkIsolation: 'netns',
    orgFeatures: async () => ALL_ORG_FEATURES,
  });
  // The interpreter is there; this organization has not turned scripts on.
  disabledServer = createSandboxServer({
    apiKeys: [API_KEY],
    scripts: runner,
    scriptsNetworkIsolation: 'netns',
    orgFeatures: async () => ({ ...ALL_ORG_FEATURES, scripts: false }),
  });
  // No network isolation here, and this organization has not accepted
  // runs on the container's network.
  unavailableServer = createSandboxServer({
    apiKeys: [API_KEY],
    scripts: runner,
    scriptsNetworkIsolation: null,
    orgFeatures: async () => ({ ...ALL_ORG_FEATURES, scriptsAllowNetwork: false }),
  });
  enabledBase = await listen(enabledServer);
  disabledBase = await listen(disabledServer);
  unavailableBase = await listen(unavailableServer);
});

afterAll(async () => {
  await new Promise((resolve) => enabledServer.close(resolve));
  await new Promise((resolve) => disabledServer.close(resolve));
  await new Promise((resolve) => unavailableServer.close(resolve));
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('/v1/scripts/run', () => {
  it('is closed where scripts are not enabled', async () => {
    const { status, json } = await post(disabledBase, 'scripts/run', {
      ...TARGET,
      code: 'print(1)',
    });
    expect(status).toBe(503);
    expect(json.error.type).toBe('scripts_unavailable');
  });

  it('is closed with the reason where no network isolation works and the org has not opted in, and /health says what the worker can do', async () => {
    const { status, json } = await post(unavailableBase, 'scripts/run', {
      ...TARGET,
      code: 'print(1)',
    });
    expect(status).toBe(503);
    expect(json.error.type).toBe('scripts_unavailable');
    expect(json.error.message).toMatch(/cannot start a script without network access/);
    expect(run).not.toHaveBeenCalled();
    type Health = { capabilities: { scripts: string } };
    const health = (await (await fetch(`${unavailableBase}/health`)).json()) as Health;
    expect(health.capabilities.scripts).toBe('network_only');
    const served = (await (await fetch(`${enabledBase}/health`)).json()) as Health;
    expect(served.capabilities.scripts).toBe('isolated');
    // The organization's switch is not the worker's to report.
    const off = (await (await fetch(`${disabledBase}/health`)).json()) as Health;
    expect(off.capabilities.scripts).toBe('isolated');
  });

  it('requires a bearer key', async () => {
    const response = await fetch(`${enabledBase}/v1/scripts/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...TARGET, code: 'print(1)' }),
    });
    expect(response.status).toBe(401);
  });

  it('checks the body before the runner is asked', async () => {
    expect((await post(enabledBase, 'scripts/run', { code: 'print(1)' })).status).toBe(400);
    expect((await post(enabledBase, 'scripts/run', { ...TARGET, code: '' })).status).toBe(400);
    expect(
      (await post(enabledBase, 'scripts/run', { ...TARGET, code: 'print(1)', files: ['nope'] }))
        .status
    ).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it('answers an unknown script verb 404', async () => {
    expect((await post(enabledBase, 'scripts/stop', TARGET)).status).toBe(404);
  });

  it('runs the script with the caller’s target, files and bounded timeout, and answers the outcome', async () => {
    run.mockResolvedValueOnce({
      exitCode: 0,
      signal: null,
      stdout: 'ok\n',
      stderr: '',
      timedOut: false,
      interrupted: false,
      truncated: false,
      durationMs: 120,
      timeoutMs: 5_000,
      inputs: [{ id: FILE_ID, filename: 'r.csv', path: 'in/r.csv', sizeBytes: 3 }],
      outputs: [
        {
          id: 'out-1',
          filename: 'm.csv',
          contentType: 'text/csv',
          sizeBytes: 9,
          source: 'script',
          batchId: null,
          createdAt: new Date('2026-10-08T00:00:00Z'),
          expiresAt: new Date('2026-10-09T00:00:00Z'),
        },
      ],
      skippedOutputs: [{ filename: 'x', reason: 'empty' }],
      networkIsolated: true,
      uidIsolated: true,
    });
    const { status, json } = await post(enabledBase, 'scripts/run', {
      ...TARGET,
      code: 'print("ok")',
      files: [FILE_ID, FILE_ID],
      timeoutMs: 5_000,
    });
    expect(status).toBe(200);
    expect(run).toHaveBeenCalledWith(
      TARGET,
      expect.objectContaining({ code: 'print("ok")', fileIds: [FILE_ID], timeoutMs: 5_000 })
    );
    expect(run.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
    expect(json).toMatchObject({
      exitCode: 0,
      stdout: 'ok\n',
      inputs: [{ path: 'in/r.csv' }],
      outputs: [{ id: 'out-1', filename: 'm.csv', createdAt: '2026-10-08T00:00:00.000Z' }],
      skippedOutputs: [{ filename: 'x', reason: 'empty' }],
      networkIsolated: true,
    });
  });

  it('bounds the timeout and reads an absent files list as "every staged file"', async () => {
    run.mockResolvedValueOnce({
      exitCode: 0,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      interrupted: false,
      truncated: false,
      durationMs: 1,
      timeoutMs: 600_000,
      inputs: [],
      outputs: [],
      skippedOutputs: [],
      networkIsolated: false,
      uidIsolated: false,
    });
    await post(enabledBase, 'scripts/run', { ...TARGET, code: 'print(1)', timeoutMs: 99_999_999 });
    expect(run.mock.calls[0]![1]).toMatchObject({ fileIds: null, timeoutMs: 600_000 });
  });

  it('maps the runner’s refusals to their statuses', async () => {
    for (const [type, status] of [
      ['not_found', 404],
      ['too_large', 413],
      ['busy', 429],
    ] as const) {
      run.mockRejectedValueOnce(new ScriptRunError({ type, message: `because ${type}` }));
      const answer = await post(enabledBase, 'scripts/run', { ...TARGET, code: 'print(1)' });
      expect(answer.status).toBe(status);
      expect(answer.json.error).toEqual({ type, message: `because ${type}` });
    }
  });
});

/**
 * A tool script over the wire: its calls come out as lines of a stream,
 * the answers go back in by the run's id, and only from who started it.
 */
describe('scripts/tools', () => {
  type Line = Record<string, any>;

  async function* lines(response: Response): AsyncGenerator<Line> {
    const decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n')) {
        yield JSON.parse(pending.slice(0, end)) as Line;
        pending = pending.slice(end + 1);
      }
    }
  }

  let server: Server;
  let base: string;
  const toolRun = jest.fn();

  beforeAll(async () => {
    server = createSandboxServer({
      apiKeys: [API_KEY],
      toolScripts: { run: toolRun } as any,
      scriptsNetworkIsolation: 'netns',
      orgFeatures: async () => ALL_ORG_FEATURES,
    });
    base = await listen(server);
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const start = (body: unknown) =>
    fetch(`${base}/v1/scripts/tools/run`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('names the run as it starts, and stops it on its caller’s word alone', async () => {
    toolRun.mockImplementation(async (_target, input) => {
      input.onStarted();
      await new Promise<void>((resolve) =>
        input.stop.addEventListener('abort', () => resolve(), { once: true })
      );
      return {
        exitCode: 0,
        signal: null,
        stdout: 'read 3 of 9\n',
        stderr: '',
        timedOut: false,
        interrupted: true,
        truncated: false,
        durationMs: 5,
        timeoutMs: 1000,
        stopped: 'stopped',
        returned: { value: { read: 3 } },
        calls: 3,
        networkIsolated: true,
        uidIsolated: true,
      };
    });
    const response = await start({ ...TARGET, code: 'return 1' });
    const seen: Line[] = [];
    for await (const line of lines(response)) {
      seen.push(line);
      if (line.type !== 'started') continue;
      const stranger = await post(base, 'scripts/tools/stop', {
        subject: 'mallory',
        runId: line.runId,
      });
      expect(stranger.status).toBe(404);
      const stopped = await post(base, 'scripts/tools/stop', { ...TARGET, runId: line.runId });
      expect(stopped.status).toBe(200);
    }
    expect(seen[0].type).toBe('started');
    // Stopped, and what it had by then comes back with the outcome.
    expect(seen[seen.length - 1]).toMatchObject({
      type: 'done',
      stopped: 'stopped',
      interrupted: true,
      stdout: 'read 3 of 9\n',
      returned: { read: 3 },
    });
  });

  it('hands the program what an earlier run kept, and streams its steps', async () => {
    toolRun.mockImplementation(async (_target, input) => {
      input.onStep({ key: 'Finding', name: 'Finding', state: 'kept' });
      input.onStep({ key: 'Totalling', name: 'Totalling', state: 'done', value: 7 });
      return {
        exitCode: 0,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        interrupted: false,
        truncated: false,
        durationMs: 5,
        timeoutMs: 1000,
        stopped: null,
        returned: null,
        calls: 0,
        networkIsolated: true,
        uidIsolated: true,
      };
    });
    const response = await start({ ...TARGET, code: 'return 1', saved: { Finding: ['A'] } });
    const seen: Line[] = [];
    for await (const line of lines(response)) seen.push(line);
    expect(toolRun.mock.calls[toolRun.mock.calls.length - 1][1].saved).toEqual({ Finding: ['A'] });
    expect(seen.filter((line) => line.type === 'step')).toEqual([
      expect.objectContaining({ key: 'Finding', state: 'kept', runId: expect.any(String) }),
      expect.objectContaining({ key: 'Totalling', state: 'done', value: 7 }),
    ]);
  });

  it('streams each call, takes its answer, and ends with the outcome', async () => {
    toolRun.mockImplementation(async (_target, input) => {
      const answer = await input.onCall({ id: 0, tool: 'jira_search', args: { jql: 'x' } });
      return {
        exitCode: 0,
        signal: null,
        stdout: answer.text,
        stderr: '',
        timedOut: false,
        interrupted: false,
        truncated: false,
        durationMs: 5,
        timeoutMs: 1000,
        returned: { value: 7 },
        calls: 1,
        networkIsolated: true,
        uidIsolated: true,
      };
    });
    const response = await start({ ...TARGET, code: 'return 7' });
    expect(response.status).toBe(200);
    const seen: Line[] = [];
    for await (const line of lines(response)) {
      seen.push(line);
      if (line.type !== 'call') continue;
      expect(line).toMatchObject({ id: 0, tool: 'jira_search', args: { jql: 'x' } });
      // Somebody else's answer to this run is not taken.
      const stranger = await post(base, 'scripts/tools/answer', {
        subject: 'mallory',
        runId: line.runId,
        id: 0,
        result: { text: 'forged' },
      });
      expect(stranger.status).toBe(404);
      const answered = await post(base, 'scripts/tools/answer', {
        ...TARGET,
        runId: line.runId,
        id: 0,
        result: { text: '3 issues', data: null, isError: false },
      });
      expect(answered.status).toBe(200);
    }
    expect(seen.at(-1)).toMatchObject({
      type: 'done',
      exitCode: 0,
      stdout: '3 issues',
      returned: 7,
    });
  });

  it('answers a refused run as a plain error, not a stream', async () => {
    toolRun.mockRejectedValue(new ScriptRunError({ type: 'busy', message: 'already running' }));
    const response = await start({ ...TARGET, code: 'return 1' });
    expect(response.status).toBe(429);
    expect(((await response.json()) as Line).error.type).toBe('busy');
  });

  it('has no run to answer once it ended', async () => {
    const answered = await post(base, 'scripts/tools/answer', {
      ...TARGET,
      runId: '11111111-1111-4111-8111-111111111111',
      id: 0,
      result: { text: 'late' },
    });
    expect(answered.status).toBe(404);
  });

  it('is closed where the organization has scripts off', async () => {
    const response = await fetch(`${disabledBase}/v1/scripts/tools/run`, {
      method: 'POST',
      headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...TARGET, code: 'return 1' }),
    });
    expect(response.status).toBe(503);
  });
});
