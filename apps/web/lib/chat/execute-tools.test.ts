/**
 * execute_tools against a scripted sandbox: the program's calls are made
 * by this process through the turn's own tools, decided one by one; the
 * model reads only the report; and the run is kept for the thread's card.
 */

import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import type { sbRunToolScript } from '@renkei/sandbox-client';
import { executeToolsTool } from './execute-tools';
import type { ScriptSurface } from './execute-tools.model';
import { resourceCipher } from './content-crypto';
import { textResult, type LocalToolContext } from './local-tools';
import type { SubagentRecorder } from './subagent-runs';
import { emptyLayers, type ToolKind } from './tool-decision';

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

/** A connector client that answers every call with `callTool`. */
function connectors(
  callTool: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>
): McpClient {
  return { initialize: async () => undefined, listTools: async () => [], callTool };
}

function surface(): ScriptSurface {
  return {
    kinds: new Map<string, ToolKind>([
      ['jira_search', 'read'],
      ['jira_add_comment', 'act'],
      ['chat_note', 'act'],
    ]),
    unscriptable: new Set(),
    layers: { ...emptyLayers(), auto: { highRisk: (name) => !name.startsWith('chat_') } },
  };
}

function recorder() {
  return {
    start: jest.fn<ReturnType<SubagentRecorder['start']>, Parameters<SubagentRecorder['start']>>(
      async () => 'run-1'
    ),
    progress: jest.fn<
      ReturnType<SubagentRecorder['progress']>,
      Parameters<SubagentRecorder['progress']>
    >(async () => undefined),
    finish: jest.fn<ReturnType<SubagentRecorder['finish']>, Parameters<SubagentRecorder['finish']>>(
      async () => undefined
    ),
  };
}

function context(more: Partial<LocalToolContext> = {}): LocalToolContext {
  return {
    subject: 'auth0|ada',
    chatId: 'chat-1',
    cipher: resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    }),
    spaceId: null,
    readOnly: false,
    toolUseId: 'toolu_1',
    sandboxScope: 'chat:chat-1',
    ...more,
  };
}

const INPUT = { summary: 'Counting open tickets', code: 'return 1' };

describe('execute_tools', () => {
  it('makes the script’s calls through the turn’s tools and answers with the report alone', async () => {
    const callTool = jest.fn(async () => textResult('[{"key":"OPS-1"},{"key":"OPS-2"}]'));
    const note = jest.fn(async () => textResult('noted'));
    const runScript = sandbox(async (call) => {
      const found = await call({ id: 0, tool: 'jira_search', args: { jql: 'open' } });
      await call({ id: 1, tool: 'chat_note', args: { text: 'two' } });
      return { open: Array.isArray(found.data) ? found.data.length : 0 };
    });
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(callTool),
      local: (name) => (name === 'chat_note' ? { timeoutMs: null, run: note } : null),
      runScript,
    });
    const result = await tool.execute(INPUT, context());
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain('"open": 2');
    expect(result.content[0].text).toContain('Tool calls made: jira_search, chat_note.');
    // The raw results stay out of what the model reads.
    expect(result.content[0].text).not.toContain('OPS-1');
    expect(callTool).toHaveBeenCalledWith(
      'jira_search',
      { jql: 'open' },
      120_000,
      expect.any(AbortSignal)
    );
    expect(note).toHaveBeenCalledWith(
      { text: 'two' },
      expect.objectContaining({ toolUseId: 'toolu_1:1', subagents: undefined })
    );
    expect(runScript.mock.calls[0][0]).toEqual({ subject: 'auth0|ada', scope: 'chat:chat-1' });
  });

  it('does not make a call the person would be asked about; the script is told why', async () => {
    const callTool = jest.fn(async () => textResult('should not happen'));
    let told = '';
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(callTool),
      local: () => null,
      runScript: sandbox(async (call) => {
        const answer = await call({ id: 0, tool: 'jira_add_comment', args: { body: 'hi' } });
        told = answer.text;
        return answer.isError;
      }),
    });
    const result = await tool.execute(INPUT, context());
    expect(callTool).not.toHaveBeenCalled();
    expect(told).toContain('a script cannot ask');
    expect(result.content[0].text).toContain('Not run from the script: jira_add_comment.');
  });

  it('tells the script a tool failed rather than ending the run', async () => {
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(async () => {
        throw new Error('socket hang up');
      }),
      local: () => null,
      runScript: sandbox(
        async (call) => (await call({ id: 0, tool: 'jira_search', args: {} })).text
      ),
    });
    const result = await tool.execute(INPUT, context());
    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain('jira_search failed: socket hang up');
  });

  it('keeps the run for the thread: the summary as its task, every call in its transcript', async () => {
    const kept = recorder();
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(async () => textResult('3 issues')),
      local: () => null,
      runScript: sandbox(async (call) => {
        await call({ id: 0, tool: 'jira_search', args: { jql: 'a' } });
        await call({ id: 1, tool: 'jira_search', args: { jql: 'b' } });
        return 'ok';
      }),
    });
    await tool.execute(INPUT, context({ subagents: kept }));
    expect(kept.start).toHaveBeenCalledWith(
      expect.objectContaining({ toolUseId: 'toolu_1', task: 'Counting open tickets' })
    );
    const [runId, outcome] = kept.finish.mock.calls[0];
    expect(runId).toBe('run-1');
    expect(outcome).toMatchObject({ status: 'completed', toolCalls: 2 });
    expect(outcome.transcript).toHaveLength(4);
  });

  it('reports a script that threw as failed, with what it had already called', async () => {
    const kept = recorder();
    const runScript = jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(
      async (_target, _input, options) => {
        await options.onCall({ id: 0, tool: 'chat_note', args: {} });
        return { ok: true, val: { ...DONE, exitCode: 1, stderr: 'TypeError: x is not iterable' } };
      }
    );
    const tool = executeToolsTool({
      surface: surface(),
      mcp: null,
      local: () => ({ timeoutMs: null, run: async () => textResult('noted') }),
      runScript,
    });
    const result = await tool.execute(INPUT, context({ subagents: kept }));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Tool calls made: chat_note.');
    expect(result.content[0].text).toContain('TypeError: x is not iterable');
    expect(kept.finish.mock.calls[0][1].status).toBe('failed');
  });

  it('stopped with the turn, the program is told rather than cut off, and the model reads what it had', async () => {
    const kept = recorder();
    const turn = new AbortController();
    const runScript = jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(
      async (_target, _input, options) => {
        await options.onCall({ id: 0, tool: 'jira_search', args: {} });
        turn.abort();
        // The sandbox's side of a stop: the program wrapped up and returned.
        expect(options.stop?.aborted).toBe(true);
        return {
          ok: true,
          val: { ...DONE, interrupted: true, stopped: 'stopped', returned: { read: 1, left: 11 } },
        };
      }
    );
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(async () => textResult('ok')),
      local: () => null,
      runScript,
    });
    const result = await tool.execute(INPUT, context({ subagents: kept, signal: turn.signal }));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('The script was stopped before it finished.');
    expect(result.content[0].text).toContain('"left": 11');
    expect(result.content[0].text).toContain('Tool calls made: jira_search.');
    expect(kept.finish.mock.calls[0][1].status).toBe('interrupted');
  });

  it('a call still waiting its turn when the stop comes is not made', async () => {
    const callTool = jest.fn(async () => textResult('ok'));
    const turn = new AbortController();
    turn.abort();
    const tool = executeToolsTool({
      surface: surface(),
      mcp: connectors(callTool),
      local: () => null,
      runScript: sandbox(
        async (call) => (await call({ id: 0, tool: 'jira_search', args: {} })).isError
      ),
    });
    await tool.execute(INPUT, context({ signal: turn.signal }));
    expect(callTool).not.toHaveBeenCalled();
  });

  it('refuses a long run the reply would wait on, and says how to send it to the background', async () => {
    const runScript = sandbox(async () => 1);
    const tool = executeToolsTool({ surface: surface(), mcp: null, local: () => null, runScript });
    const result = await tool.execute({ ...INPUT, timeoutSeconds: 3_600 }, context());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('task_id with background: true');
    expect(runScript).not.toHaveBeenCalled();
  });

  it('a background script needs a task to report to', async () => {
    const runScript = sandbox(async () => 1);
    const tool = executeToolsTool({ surface: surface(), mcp: null, local: () => null, runScript });
    const result = await tool.execute({ ...INPUT, background: true }, context());
    expect(result.content[0].text).toContain('needs a task to report to');
    expect(runScript).not.toHaveBeenCalled();
  });

  it('keeps the files its calls handed back, for the chat and not for the model to read again', async () => {
    const file = { mediaType: 'text/csv', dataBase64: 'YSxi', title: 'totals.csv' };
    const tool = executeToolsTool({
      surface: surface(),
      mcp: null,
      local: () => ({
        timeoutMs: null,
        run: async () => textResult('written', { renkeiDocuments: [file] }),
      }),
      runScript: sandbox(async (call) => (await call({ id: 0, tool: 'chat_note', args: {} })).text),
    });
    const result = await tool.execute(INPUT, context());
    expect(result.meta).toEqual({ renkeiDocuments: [file], renkeiDocumentsShown: false });
  });

  it('says so when the sandbox cannot run it', async () => {
    const tool = executeToolsTool({
      surface: surface(),
      mcp: null,
      local: () => null,
      runScript: jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(async () => ({
        ok: false,
        err: { kind: 'op', type: 'busy', message: 'already running', status: 429 },
      })),
    });
    const result = await tool.execute(INPUT, context());
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('The script could not be run: already running');
  });

  it('refuses an empty script before the sandbox is asked', async () => {
    const runScript = sandbox(async () => null);
    const tool = executeToolsTool({ surface: surface(), mcp: null, local: () => null, runScript });
    const result = await tool.execute({ summary: 'x', code: '  ' }, context());
    expect(result.isError).toBe(true);
    expect(runScript).not.toHaveBeenCalled();
  });
});
