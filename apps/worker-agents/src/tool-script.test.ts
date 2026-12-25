/**
 * A bot's tool script against a scripted sandbox: the program calls the
 * bot's read tools and nothing else, the model reads the report with
 * what failed, and the run's own time bounds it.
 */

import {
  TOOL_SCRIPT_DEFAULT_TIMEOUT_MS,
  TOOL_SCRIPT_MAX_TIMEOUT_MS,
} from '@renkei/connector-sandbox';
import type { sbRunToolScript } from '@renkei/sandbox-client';
import { botScriptTimeoutMs, runBotScript, type BotScriptInput } from './tool-script';

type RunScript = typeof sbRunToolScript;
type Calls = Parameters<RunScript>[2]['onCall'];

const DONE = {
  exitCode: 0,
  signal: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  interrupted: false,
  truncated: false,
  durationMs: 10,
  timeoutMs: 120_000,
  stopped: null,
  calls: 0,
  networkIsolated: true,
  uidIsolated: true,
};

/** A sandbox whose program is `program`: it calls tools through `call` and returns a value. */
function sandbox(program: (call: Calls) => Promise<unknown>): jest.MockedFunction<RunScript> {
  return jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(
    async (_target, _input, options) => ({
      ok: true,
      val: { ...DONE, returned: await program(options.onCall) },
    })
  );
}

const text = (said: string) => ({ content: [{ type: 'text', text: said }] });

function input(more: Partial<BotScriptInput>): BotScriptInput {
  return {
    args: { code: 'return 1' },
    subject: 'auth0|ada',
    reads: (name) => name === 'jira_search' || name === 'jira_get_issue',
    stages: (name) => name === 'jira_add_comment',
    call: async () => text('ok'),
    leftMs: 30 * 60_000,
    stop: new AbortController().signal,
    runScript: sandbox(async () => 1),
    ...more,
  };
}

describe('a bot’s tool script', () => {
  it('makes the program’s reads on the run’s client and answers with the report alone', async () => {
    const call = jest.fn(async (name: string) =>
      name === 'jira_search' ? text('["OPS-1","OPS-2"]') : text('a long ticket body')
    );
    const runScript = sandbox(async (ask) => {
      const found = await ask({ id: 0, tool: 'jira_search', args: { jql: 'open' } });
      const keys = Array.isArray(found.data) ? found.data : [];
      for (const [at, key] of keys.entries()) {
        await ask({ id: at + 1, tool: 'jira_get_issue', args: { key } });
      }
      return { read: keys.length };
    });
    const outcome = await runBotScript(input({ call, runScript }));
    expect(outcome).toMatchObject({ isError: false, calls: 3 });
    expect(outcome.text).toContain('"read": 2');
    expect(outcome.text).toContain('Tool calls made: jira_search, jira_get_issue ×2.');
    expect(outcome.text).not.toContain('a long ticket body');
    expect(runScript.mock.calls[0][0]).toEqual({ subject: 'auth0|ada' });
  });

  it('does not make a call that changes something; the program is told to have it staged', async () => {
    const call = jest.fn(async () => text('should not happen'));
    let told = '';
    const outcome = await runBotScript(
      input({
        call,
        runScript: sandbox(async (ask) => {
          told = (await ask({ id: 0, tool: 'jira_add_comment', args: {} })).text;
          return null;
        }),
      })
    );
    expect(call).not.toHaveBeenCalled();
    expect(told).toContain('propose it with stage_actions');
    expect(outcome.text).toContain('Not run from the script: jira_add_comment.');
    expect(outcome.calls).toBe(0);
  });

  it('tells the model what a failed read said', async () => {
    const outcome = await runBotScript(
      input({
        call: async () => {
          throw new Error('socket hang up');
        },
        runScript: sandbox(
          async (ask) => (await ask({ id: 0, tool: 'jira_search', args: {} })).isError
        ),
      })
    );
    expect(outcome.text).toContain('- jira_search: jira_search failed: socket hang up');
  });

  it('stopped with its run, hands the model what it had', async () => {
    const stop = new AbortController();
    const runScript = jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(
      async (_target, _input, options) => {
        await options.onCall({ id: 0, tool: 'jira_search', args: {} });
        stop.abort();
        return {
          ok: true,
          val: { ...DONE, interrupted: true, stopped: 'stopped', stdout: 'read 1 of 40\n' },
        };
      }
    );
    const outcome = await runBotScript(input({ stop: stop.signal, runScript }));
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('The script was stopped before it finished.');
    expect(outcome.text).toContain('read 1 of 40');
  });

  it('is not started with no active time left', async () => {
    const runScript = sandbox(async () => 1);
    const outcome = await runBotScript(input({ leftMs: 2_000, runScript }));
    expect(outcome.isError).toBe(true);
    expect(runScript).not.toHaveBeenCalled();
  });

  it('runs no longer than the run has left, whatever it asks for', () => {
    expect(botScriptTimeoutMs(undefined, 3_600_000)).toBe(TOOL_SCRIPT_DEFAULT_TIMEOUT_MS);
    expect(botScriptTimeoutMs(7_200, 3_600_000)).toBe(3_600_000);
    expect(botScriptTimeoutMs(100 * 3_600, 100 * 3_600_000)).toBe(TOOL_SCRIPT_MAX_TIMEOUT_MS);
  });
});
