/**
 * The tool script runner against a real Node and a real temporary disk:
 * a program's tool calls reach whoever started the run and their answers
 * reach the program, what it prints and returns comes back, a failed call
 * is a rejection it can catch, the run directory is gone afterwards, and
 * the wall clock, the call ceiling and one-run-per-caller hold.
 */

import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOL_SCRIPT_MAX_CALLS, type ToolScriptAnswer } from '@renkei/connector-sandbox';
import { ScriptRunError } from './scripts';
import { ToolScriptRunner, toolScriptCommand, type ToolScriptCall } from './tool-scripts';

const TARGET = { subject: 'auth0|alice' };

let runsRoot: string;
let runner: ToolScriptRunner;

beforeAll(async () => {
  runsRoot = await mkdtemp(join(tmpdir(), 'tool-scripts-'));
  // Traversable by a caller's uid and listable by nobody else, as the
  // worker's runs root is (scripts.ts, prepare).
  await chmod(runsRoot, 0o711);
  // No network namespace here: the uid drop and the namespace are
  // scripts.test.ts's to prove, and a run is started the same way.
  runner = new ToolScriptRunner({ runsRoot, node: process.execPath, networkIsolation: null });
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

  it('is stopped past the call ceiling', async () => {
    const outcome = await run(`for (;;) await tools.ping({});`, async () => ok('pong'));
    expect(outcome.exitCode).not.toBe(0);
    expect(outcome.calls).toBe(TOOL_SCRIPT_MAX_CALLS);
    expect(outcome.stderr).toContain(`more than ${TOOL_SCRIPT_MAX_CALLS} tool calls`);
  });

  it('is killed at its wall clock', async () => {
    const outcome = await runner.run(TARGET, {
      code: `await new Promise(() => setInterval(() => {}, 1000));`,
      timeoutMs: 1_000,
      onCall: async () => ok(''),
    });
    expect(outcome.timedOut).toBe(true);
  });

  it('runs one at a time for a caller', async () => {
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = (): void => undefined;
    const started = new Promise<void>((resolve) => (asked = resolve));
    const first = run(`await tools.wait({});`, async () => {
      asked();
      await held;
      return ok('');
    });
    await started;
    await expect(run(`return 1;`, async () => ok(''))).rejects.toBeInstanceOf(ScriptRunError);
    release();
    expect((await first).exitCode).toBe(0);
  });
});

describe('the command a tool script starts behind', () => {
  it('bounds the heap, and the process count only on a uid of its own', () => {
    expect(toolScriptCommand('/usr/bin/node', true)).toContain('ulimit -u ');
    expect(toolScriptCommand('/usr/bin/node', false)).not.toContain('-u ');
    expect(toolScriptCommand('/usr/bin/node', false)).toContain('--max-old-space-size=');
  });
});
