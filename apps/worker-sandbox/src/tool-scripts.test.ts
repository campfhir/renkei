/**
 * The tool script runner against a real Node and a real temporary disk:
 * a program's tool calls reach whoever started the run and their answers
 * reach the program, what it prints and returns comes back, a failed call
 * is a rejection it can catch, the run directory is gone afterwards, and
 * a run that is stopped — by its caller, its clock or its call ceiling —
 * is told first and hands back what it had.
 */

import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TOOL_SCRIPT_MAX_RUNS_PER_CALLER,
  type ToolScriptAnswer,
  type ToolScriptStep,
} from '@renkei/connector-sandbox';
import { ScriptRunError } from './scripts';
import { ToolScriptRunner, toolScriptCommand, type ToolScriptCall } from './tool-scripts';

const TARGET = { subject: 'auth0|alice' };
const MAX_CALLS = 25;

let runsRoot: string;
let runner: ToolScriptRunner;

beforeAll(async () => {
  runsRoot = await mkdtemp(join(tmpdir(), 'tool-scripts-'));
  // Traversable by a caller's uid and listable by nobody else, as the
  // worker's runs root is (scripts.ts, prepare).
  await chmod(runsRoot, 0o711);
  // No network namespace here: the uid drop and the namespace are
  // scripts.test.ts's to prove, and a run is started the same way.
  runner = new ToolScriptRunner({
    runsRoot,
    node: process.execPath,
    networkIsolation: null,
    stopGraceMs: 500,
    maxCalls: MAX_CALLS,
  });
});

afterAll(async () => {
  await rm(runsRoot, { recursive: true, force: true });
});

const ok = (text: string, data: unknown = null): ToolScriptAnswer => ({
  text,
  data,
  isError: false,
});

function run(code: string, onCall: (call: ToolScriptCall) => Promise<ToolScriptAnswer>) {
  return runner.run(TARGET, { code, timeoutMs: 20_000, onCall });
}

describe('a tool script', () => {
  it('calls tools, gets their answers, and hands back what it prints and returns', async () => {
    const seen: ToolScriptCall[] = [];
    const outcome = await run(
      `const issues = await tools.jira_search({ jql: 'project = OPS' });
       const details = await Promise.all(issues.data.keys.map((key) => tools.jira_get_issue({ key })));
       console.log(details.map((detail) => detail.text).join(','));
       return { count: details.length };`,
      async (call) => {
        seen.push(call);
        return call.tool === 'jira_search'
          ? ok('2 issues', { keys: ['OPS-1', 'OPS-2'] })
          : ok(String(call.args.key));
      }
    );
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout.trim()).toBe('OPS-1,OPS-2');
    expect(outcome.returned).toEqual({ value: { count: 2 } });
    expect(outcome.calls).toBe(3);
    expect(seen.map((call) => call.tool)).toEqual([
      'jira_search',
      'jira_get_issue',
      'jira_get_issue',
    ]);
    expect(await readdir(runsRoot)).toEqual([]);
  });

  it('sees a failed call as an error it can catch', async () => {
    const outcome = await run(
      `try { await tools.outlook_send({}); } catch (error) { console.log('caught: ' + error.message); }`,
      async () => ({ text: 'not allowed in a script', data: null, isError: true })
    );
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout.trim()).toBe('caught: not allowed in a script');
    expect(outcome.returned).toBeNull();
  });

  it('exits non-zero with the stack when it throws', async () => {
    const outcome = await run(`throw new Error('boom');`, async () => ok(''));
    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain('boom');
  });

  it('is told a call could not be made when the caller of the run throws', async () => {
    const outcome = await run(
      `try { await tools.x({}); } catch (error) { console.log(error.message); }`,
      async () => {
        throw new Error('the line dropped');
      }
    );
    expect(outcome.stdout).toContain('x could not be called: the line dropped');
  });

  it('at its call ceiling is told, and returns what it has', async () => {
    const outcome = await run(
      `let made = 0;
       try {
         for (;;) { await tools.ping({}); made += 1; }
       } catch (error) {
         return { made, why: error.name, stopped: run.stopped };
       }`,
      async () => ok('pong')
    );
    expect(outcome.stopped).toBe('calls');
    expect(outcome.calls).toBe(MAX_CALLS);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.returned).toEqual({
      value: { made: MAX_CALLS, why: 'ScriptStopped', stopped: true },
    });
  });

  it('at its time limit keeps what it printed, and is killed when it does not wrap up', async () => {
    const outcome = await runner.run(TARGET, {
      code: `console.log('halfway');
             await new Promise(() => setInterval(() => {}, 1000));`,
      timeoutMs: 1_000,
      onCall: async () => ok(''),
    });
    expect(outcome.timedOut).toBe(true);
    expect(outcome.stopped).toBe('time');
    expect(outcome.exitCode).not.toBe(0);
    expect(outcome.stdout).toContain('halfway');
  });

  it('stopped by its caller mid-call, the call rejects and the program hands back its partial work', async () => {
    const stop = new AbortController();
    const outcome = await runner.run(TARGET, {
      code: `const read = [];
             try {
               for (const key of ['A', 'B', 'C']) read.push((await tools.read({ key })).text);
             } catch (error) {
               if (!run.stopped) throw error;
             }
             return { read, reason: run.reason };`,
      timeoutMs: 20_000,
      stop: stop.signal,
      onCall: async (call) => {
        if (call.args.key !== 'B') return ok(String(call.args.key));
        stop.abort();
        return new Promise<ToolScriptAnswer>(() => undefined);
      },
    });
    expect(outcome.stopped).toBe('stopped');
    expect(outcome.interrupted).toBe(true);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.returned).toEqual({
      value: { read: ['A'], reason: 'The script was stopped' },
    });
  });

  it('stopped and not caught, ends failed with one line saying so and what it printed', async () => {
    const stop = new AbortController();
    const outcome = await runner.run(TARGET, {
      code: `console.log('one'); await tools.wait({}); console.log('never');`,
      timeoutMs: 20_000,
      stop: stop.signal,
      onCall: async () => {
        stop.abort();
        return new Promise<ToolScriptAnswer>(() => undefined);
      },
    });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.stdout.trim()).toBe('one');
    expect(outcome.stderr.trim()).toBe('The script was stopped; no more tool calls are made.');
  });

  it('names its steps as it goes, and says which step a call was made in', async () => {
    const steps: ToolScriptStep[] = [];
    const calls: ToolScriptCall[] = [];
    const outcome = await runner.run(TARGET, {
      code: `const found = await run.step('Finding tickets', async () => (await tools.search({})).data);
             const read = await run.step('Reading tickets', () => Promise.all(found.map((key) => tools.get({ key }))));
             await run.step('Reading tickets', async () => undefined);
             await tools.loose({});
             return read.length;`,
      timeoutMs: 20_000,
      onStep: (step) => steps.push(step),
      onCall: async (call) => {
        calls.push(call);
        return ok('', ['A', 'B']);
      },
    });
    expect(outcome.returned).toEqual({ value: 2 });
    expect(steps.map((step) => [step.key, step.state])).toEqual([
      ['Finding tickets', 'working'],
      ['Finding tickets', 'done'],
      ['Reading tickets', 'working'],
      ['Reading tickets', 'done'],
      // The name used again is a step of its own.
      ['Reading tickets #2', 'working'],
      ['Reading tickets #2', 'done'],
    ]);
    expect(steps[1].value).toEqual(['A', 'B']);
    expect(calls.map((call) => [call.tool, call.step])).toEqual([
      ['search', 'Finding tickets'],
      ['get', 'Reading tickets'],
      ['get', 'Reading tickets'],
      ['loose', null],
    ]);
  });

  it('started again with what its steps kept, takes those values and runs only the rest', async () => {
    const steps: ToolScriptStep[] = [];
    const calls: string[] = [];
    const outcome = await runner.run(TARGET, {
      code: `const found = await run.step('Finding tickets', async () => (await tools.search({})).data);
             const total = await run.step('Totalling', async () => (await tools.total({ found })).data);
             return { found, total };`,
      timeoutMs: 20_000,
      saved: { 'Finding tickets': ['A', 'B'] },
      onStep: (step) => steps.push(step),
      onCall: async (call) => {
        calls.push(call.tool);
        return ok('', 7);
      },
    });
    expect(outcome.returned).toEqual({ value: { found: ['A', 'B'], total: 7 } });
    expect(calls).toEqual(['total']);
    expect(steps.map((step) => [step.key, step.state])).toEqual([
      ['Finding tickets', 'kept'],
      ['Totalling', 'working'],
      ['Totalling', 'done'],
    ]);
  });

  it('says a step failed and lets the program decide; a value that is not JSON is done but not kept', async () => {
    const steps: ToolScriptStep[] = [];
    const outcome = await runner.run(TARGET, {
      code: `const loop = {}; loop.self = loop;
             await run.step('Circular', async () => loop);
             try { await run.step('Breaking', async () => { throw new Error('no such board'); }); }
             catch (error) { return error.message; }`,
      timeoutMs: 20_000,
      onStep: (step) => steps.push(step),
      onCall: async () => ok(''),
    });
    expect(outcome.returned).toEqual({ value: 'no such board' });
    expect(steps.filter((step) => step.state !== 'working')).toEqual([
      { key: 'Circular', name: 'Circular', state: 'done', unsaved: true },
      { key: 'Breaking', name: 'Breaking', state: 'failed', error: 'no such board' },
    ]);
  });

  it('runs a few at once for a caller, and refuses the one past that', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let waiting = 0;
    let all = (): void => undefined;
    const started = new Promise<void>((resolve) => (all = resolve));
    const first = Array.from({ length: TOOL_SCRIPT_MAX_RUNS_PER_CALLER }, () =>
      run(`await tools.wait({});`, async () => {
        waiting += 1;
        if (waiting === TOOL_SCRIPT_MAX_RUNS_PER_CALLER) all();
        await held;
        return ok('');
      })
    );
    await started;
    await expect(run(`return 1;`, async () => ok(''))).rejects.toBeInstanceOf(ScriptRunError);
    release();
    for (const outcome of await Promise.all(first)) expect(outcome.exitCode).toBe(0);
  });
});

describe('the command a tool script starts behind', () => {
  it('bounds the heap, and the process count only on a uid of its own', () => {
    expect(toolScriptCommand('/usr/bin/node', true)).toContain('ulimit -u ');
    expect(toolScriptCommand('/usr/bin/node', false)).not.toContain('-u ');
    expect(toolScriptCommand('/usr/bin/node', false)).toContain('--max-old-space-size=');
  });
});
