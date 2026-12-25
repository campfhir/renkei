/**
 * A tool script's checkpoints, on a test database: the steps a program
 * names are kept as they finish, a later run that names the earlier one
 * starts with them, and a script that changed something outside a
 * finished step is marked as not safe to start again.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { McpClient } from '@renkei/mcp-client';
import type { sbRunToolScript, WireToolScriptStep } from '@renkei/sandbox-client';
import { executeToolsTool } from './execute-tools';
import type { ScriptSurface } from './execute-tools.model';
import { resourceCipher } from './content-crypto';
import { textResult, type LocalToolContext } from './local-tools';
import { createTask, listTasks } from './tasks/store';
import { emptyLayers, type ToolKind } from './tool-decision';

type RunScript = typeof sbRunToolScript;
type Options = Parameters<RunScript>[2];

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

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

useTestDataStore();

let CHAT: string;

beforeEach(async () => {
  CHAT = await getDataStore().chats.create({
    ownerSubject: 'ann',
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
});

const surface: ScriptSurface = {
  kinds: new Map<string, ToolKind>([
    ['jira_search', 'read'],
    ['chat_note', 'act'],
  ]),
  unscriptable: new Set(),
  layers: { ...emptyLayers(), auto: { highRisk: () => false } },
};

const connectors: McpClient = {
  initialize: async () => undefined,
  listTools: async () => [],
  callTool: async () => textResult('ok'),
};

const context = (toolUseId: string): LocalToolContext => ({
  subject: 'ann',
  chatId: CHAT,
  cipher,
  spaceId: null,
  readOnly: false,
  toolUseId,
  sandboxScope: `chat:${CHAT}`,
});

/**
 * A sandbox whose program is `program`. It is handed what an earlier run
 * kept, and says its steps through `step` the way the harness does.
 */
function sandbox(
  program: (
    saved: Record<string, unknown>,
    options: Options & { step(step: WireToolScriptStep): void }
  ) => Promise<Partial<typeof DONE> & { returned?: unknown }>
): jest.MockedFunction<RunScript> {
  return jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(async (_target, input, options) => ({
    ok: true,
    val: {
      ...DONE,
      ...(await program(input.saved ?? {}, {
        ...options,
        step: (step) => options.onStep?.(step),
      })),
    },
  }));
}

const tool = (runScript: RunScript) =>
  executeToolsTool({
    surface,
    mcp: connectors,
    local: (name) =>
      name === 'chat_note' ? { timeoutMs: null, run: async () => textResult('noted') } : null,
    runScript,
  });

const done = (name: string, value: unknown): WireToolScriptStep => ({
  key: name,
  name,
  state: 'done',
  value,
});

/** Wait for `holds`: what a background script does, it does behind its call. */
async function until(holds: () => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await holds()) return;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('it never held');
}

const runOf = async (toolUseId: string) => {
  const run = await getDataStore().toolScriptRuns.findByCall({ chatId: CHAT }, toolUseId);
  if (!run) throw new Error(`no script run for ${toolUseId}`);
  return run;
};

describe('a tool script’s checkpoints', () => {
  it('keeps each step that finished, sealed, and tells the model how to go on when the script fails', async () => {
    const result = await tool(
      sandbox(async (_saved, run) => {
        run.step({ key: 'Finding', name: 'Finding', state: 'working' });
        run.step(done('Finding', ['OPS-1', 'OPS-2']));
        run.step({ key: 'Reading', name: 'Reading', state: 'working' });
        run.step({ key: 'Reading', name: 'Reading', state: 'failed', error: 'no such board' });
        return { exitCode: 1, stderr: 'Error: no such board' };
      })
    ).execute({ summary: 'Sweep', code: 'return 1' }, context('toolu_a'));

    const run = await runOf('toolu_a');
    expect(run.status).toBe('failed');
    const kept = await getDataStore().toolScriptRuns.listCheckpoints(run.id);
    expect(kept.map((step) => step.key)).toEqual(['Finding']);
    // At rest it is sealed, and opens to what the step returned.
    expect(kept[0].value).not.toContain('OPS-1');
    expect(JSON.parse(cipher.open(kept[0].value))).toEqual(['OPS-1', 'OPS-2']);
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toContain('Steps (1 of 2 finished):');
    expect(text).toContain('- Reading: failed (no such board)');
    expect(text).toContain(`resume: "${run.id}"`);
    // What a card shows is kept too.
    expect(JSON.parse(cipher.open(run.progress ?? '')).steps).toEqual([
      { key: 'Finding', name: 'Finding', state: 'done', calls: 0 },
      { key: 'Reading', name: 'Reading', state: 'failed', calls: 0, error: 'no such board' },
    ]);
  });

  it('started with `resume`, hands the program what the earlier run kept, and its code when none is given', async () => {
    await tool(
      sandbox(async (_saved, run) => {
        run.step(done('Finding', ['OPS-1']));
        return { exitCode: 1, stderr: 'boom' };
      })
    ).execute({ summary: 'Sweep', code: 'return "first";' }, context('toolu_a'));
    const earlier = await runOf('toolu_a');

    const seen: { saved: Record<string, unknown>; code: string }[] = [];
    const again = jest.fn<ReturnType<RunScript>, Parameters<RunScript>>(async (_t, input) => {
      seen.push({ saved: input.saved ?? {}, code: input.code });
      return { ok: true, val: { ...DONE, returned: 'done' } };
    });
    const result = await tool(again).execute(
      { summary: 'Sweep again', resume: earlier.id },
      context('toolu_b')
    );
    expect(result.isError).toBe(false);
    expect(seen).toEqual([{ saved: { Finding: ['OPS-1'] }, code: 'return "first";' }]);
    // The earlier run keeps its own; the new one has a copy to add to.
    expect((await runOf('toolu_b')).id).not.toBe(earlier.id);
  });

  it('refuses a `resume` that names no script of this chat', async () => {
    const never = jest.fn();
    const result = await tool(never).execute(
      { summary: 'x', resume: '00000000-0000-4000-8000-000000000099' },
      context('toolu_c')
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('No script of this chat goes by that id');
    expect(never).not.toHaveBeenCalled();
  });

  it('marks a script that changed something outside a finished step as not safe to start again', async () => {
    let unsafeWhileActing: boolean | undefined;
    await tool(
      sandbox(async (_saved, run) => {
        run.step({ key: 'Posting', name: 'Posting', state: 'working' });
        await run.onCall({ id: 0, tool: 'chat_note', args: {}, step: 'Posting' });
        unsafeWhileActing = (await runOf('toolu_d')).unsafe;
        run.step(done('Posting', 'posted'));
        return {};
      })
    ).execute({ summary: 'Post', code: 'return 1' }, context('toolu_d'));
    expect(unsafeWhileActing).toBe(true);
    // Its step finished and was kept: starting again would not repeat it.
    expect((await runOf('toolu_d')).unsafe).toBe(false);

    await tool(
      sandbox(async (_saved, run) => {
        await run.onCall({ id: 0, tool: 'chat_note', args: {} });
        return {};
      })
    ).execute({ summary: 'Post', code: 'return 1' }, context('toolu_e'));
    expect((await runOf('toolu_e')).unsafe).toBe(true);
  });

  it('a read changes nothing about that', async () => {
    await tool(
      sandbox(async (_saved, run) => {
        await run.onCall({ id: 0, tool: 'jira_search', args: {} });
        return {};
      })
    ).execute({ summary: 'Read', code: 'return 1' }, context('toolu_f'));
    expect((await runOf('toolu_f')).unsafe).toBe(false);
  });

  it('picked up after a restart, runs again for the same call with what was kept, on the time it had left', async () => {
    await createTask(CHAT, cipher, { title: 'Sweep the year', createdBy: 'assistant' }, new Date());
    const input = { summary: 'Sweep', code: 'return 1', task_id: 1, background: true };
    // The first process: one step kept, then it is gone mid-run.
    let release: () => void = () => {};
    const first = tool(
      sandbox(async (_saved, run) => {
        run.step(done('Finding', ['OPS-1']));
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return {};
      })
    );
    await first.execute(input, context('toolu_g'));
    await until(
      async () =>
        (await getDataStore().toolScriptRuns.listCheckpoints((await runOf('toolu_g')).id))
          .length === 1
    );

    const seen: Record<string, unknown>[] = [];
    const second = tool(
      sandbox(async (saved) => {
        seen.push(saved);
        return { returned: 'all read' };
      })
    );
    const started = await second.execute(input, { ...context('toolu_g'), scriptPickedUp: true });
    expect(started.isError).toBe(false);
    await until(async () => (await listTasks(CHAT, cipher))[0].status === 'completed');
    expect(seen).toEqual([{ Finding: ['OPS-1'] }]);
    const run = await runOf('toolu_g');
    expect(run).toMatchObject({ status: 'completed', resumes: 1 });
    expect((await listTasks(CHAT, cipher))[0].result).toContain('all read');
    release();
  });
});
