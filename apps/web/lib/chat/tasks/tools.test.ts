/**
 * The chat's task tools on a test database, as a model uses them: a plan
 * made with subtasks and dependencies, started only once its dependencies
 * are done, completed and cancelled by the rules; chat_task_wait ending the
 * turn and the chat woken when its tasks finish or the wait times out; and
 * a sub-agent handed a task — in the foreground or the background — whose
 * report completes it and wakes the waiting chat.
 */

jest.mock('../chat-keys', () => ({
  chatCipherById: jest.fn(async () =>
    jest.requireActual('../content-crypto').resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    })
  ),
}));

jest.mock('../start-turn', () => ({ startChatTurn: jest.fn() }));

import { ok, err } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import type { LlmProvider, LlmResponse, ResolvedLlm } from '@renkei/agent-llm';
import { resourceCipher } from '../content-crypto';
import { createLocalToolSet, endsTurn, type LocalToolContext } from '../local-tools';
import { chatDelegateTool } from '../chat-delegate';
import { codeDelegateTool, type OpenSubagentCheckout } from '@/lib/code/delegate';
import { startInBackground } from '../subagent-tasks';
import { createSubagentRecorder } from '../subagent-runs';
import { listTasks } from './store';
import { subagentTaskTools, taskTools, TASK_TOOL_NAMES } from './tools';
import { cancelTaskWait, getTaskWait, wakeIfReady, wakeSleepNow, type OpenWakeTurn } from './wake';
import { chatBackground } from '../background';

/** The model the sub-agents run on, as a run records it (a uuid). */
const MODEL_CONFIG = '00000000-0000-4000-8000-0000000000e1';

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

let chatId = '';

// The wait is let go before the test's database is dropped (hooks run in
// the order they are declared).
afterEach(async () => {
  await cancelTaskWait(chatId);
});

useTestDataStore();

beforeEach(async () => {
  chatId = await getDataStore().chats.create({
    ownerSubject: 'ann',
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
});

const context = (extra: Partial<LocalToolContext> = {}): LocalToolContext => ({
  subject: 'ann',
  roles: ['user'],
  chatId,
  cipher,
  spaceId: null,
  readOnly: false,
  ...extra,
});

/**
 * Turns of the event loop until `check` holds: what a tool started and did
 * not wait for writes to the database in its own time. A check that never
 * holds fails on the test's timeout.
 */
async function eventually(check: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await check())) await new Promise((resolve) => setImmediate(resolve));
}

const tools = createLocalToolSet(taskTools());
async function call(
  name: string,
  input: Record<string, unknown>,
  extra?: Partial<LocalToolContext>
) {
  const result = await tools.run(name, input, context(extra));
  return {
    result,
    text: result.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
  };
}

describe('the task tools', () => {
  it('are built in: none asks for permission, and a helper bot gets all but the two that suspend', () => {
    expect(taskTools().every((tool) => tool.readOnly === true)).toBe(true);
    const offered = subagentTaskTools().map((tool) => tool.def.name);
    expect(offered).not.toContain(TASK_TOOL_NAMES.wait);
    expect(offered).not.toContain(TASK_TOOL_NAMES.sleep);
    expect(subagentTaskTools()).toHaveLength(taskTools().length - 2);
  });

  it('plan a task with its steps as subtasks, numbered in order', async () => {
    const { text } = await call(TASK_TOOL_NAMES.create, {
      title: 'Prepare the quarterly review',
      subtasks: ['Pull the numbers', 'Draft the summary'],
    });
    expect(text).toContain('Created #1 [to do] Prepare the quarterly review');
    expect(text).toContain('#2 [to do] Pull the numbers — subtask of #1');
    expect(text).toContain('#3 [to do] Draft the summary — subtask of #1');
    const stored = await listTasks(chatId, cipher);
    expect(stored.map((task) => [task.number, task.parentId === stored[0].id])).toEqual([
      [1, false],
      [2, true],
      [3, true],
    ]);
  });

  it('a task waiting on another cannot start until it is completed, and completing says what is now ready', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Gather' });
    await call(TASK_TOOL_NAMES.create, { title: 'Write', depends_on: [1] });
    const refused = await call(TASK_TOOL_NAMES.update, { task: '#2', status: 'in_progress' });
    expect(refused.result.isError).toBe(true);
    expect(refused.text).toBe('#2 cannot start yet: it depends on #1 (to do).');
    await call(TASK_TOOL_NAMES.update, {
      task: 1,
      status: 'in_progress',
      progress: 50,
      note: 'Half read',
    });
    const done = await call(TASK_TOOL_NAMES.complete, { task: 1, result: 'Three sources' });
    expect(done.text).toContain('Completed #1 [completed] Gather');
    expect(done.text).toContain('Now ready to start: #2 [to do] Write — after #1.');
    const started = await call(TASK_TOOL_NAMES.update, { task: 2, status: 'in_progress' });
    expect(started.result.isError).toBe(false);
    const got = await call(TASK_TOOL_NAMES.get, { task: 1 });
    expect(got.text).toContain('Result: Three sources');
  });

  it('a parent completes only once its subtasks are finished; a cancel takes them along', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Parent', subtasks: ['A', 'B'] });
    const refused = await call(TASK_TOOL_NAMES.complete, { task: 1 });
    expect(refused.text).toBe('#1 still has open subtasks: #2, #3. Complete or cancel them first.');
    const cancelled = await call(TASK_TOOL_NAMES.cancel, { task: 1, reason: 'Not needed' });
    expect(cancelled.text).toContain('Also cancelled its open subtasks: #2, #3.');
    const list = await call(TASK_TOOL_NAMES.list, {});
    expect(list.text).toContain('#2 [cancelled] A');
  });

  it('a failed task records why', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Reach the API', start: true });
    const failed = await call(TASK_TOOL_NAMES.complete, {
      task: 1,
      outcome: 'failed',
      result: 'The host refused',
    });
    expect(failed.text).toContain('Failed #1 [failed] Reach the API');
    expect((await listTasks(chatId, cipher))[0]).toMatchObject({
      status: 'failed',
      result: 'The host refused',
    });
  });

  it('deleting takes the subtree and frees what depended on it', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Old', subtasks: ['Old step'] });
    await call(TASK_TOOL_NAMES.create, { title: 'Next', depends_on: ['#1'] });
    const deleted = await call(TASK_TOOL_NAMES.delete, { task: 1 });
    expect(deleted.text).toBe('Deleted #1, #2.');
    const left = await listTasks(chatId, cipher);
    expect(left.map((task) => [task.number, task.dependsOn])).toEqual([[3, []]]);
  });

  it('lists as Markdown when asked', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'One' });
    const listed = await call(TASK_TOOL_NAMES.list, { format: 'markdown' });
    expect(listed.text).toContain('- [ ] **#1** One — _to do_');
  });
});

describe('suspending on tasks', () => {
  const startChatTurn = jest.requireMock<{ startChatTurn: jest.Mock }>(
    '../start-turn'
  ).startChatTurn;
  /** Let the tools' own look at the wait (wakeSoon) run to its end. */
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  beforeEach(() => {
    startChatTurn.mockReset();
    startChatTurn.mockResolvedValue(ok({ turnId: 'turn-2' }));
  });

  it('chat_task_wait ends the turn and leaves a wait on the open tasks', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Research', start: true });
    await call(TASK_TOOL_NAMES.create, { title: 'Done already' });
    await call(TASK_TOOL_NAMES.complete, { task: 2 });
    const { result, text } = await call(TASK_TOOL_NAMES.wait, { timeout_minutes: 10 });
    expect(endsTurn(result)).toBe(true);
    expect(text).toContain('Suspended until all of #1 finish');
    const wait = await getTaskWait(chatId);
    expect(wait?.taskIds).toHaveLength(1);
    expect(wait?.mode).toBe('all');
  });

  it('answers at once, without suspending, when the tasks have already finished', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Quick' });
    await call(TASK_TOOL_NAMES.complete, { task: 1, result: 'ok' });
    const { result, text } = await call(TASK_TOOL_NAMES.wait, { tasks: [1] });
    expect(endsTurn(result)).toBe(false);
    expect(text).toContain('not suspended');
    expect(await getTaskWait(chatId)).toBeNull();
  });

  it('finishing the task wakes the chat with a note, as its owner with their roles — once', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Research', start: true });
    await call(TASK_TOOL_NAMES.wait, { tasks: [1] });
    expect(await wakeIfReady(chatId)).toBe(false);
    await call(TASK_TOOL_NAMES.complete, { task: 1, result: 'Found it' });
    await eventually(() => startChatTurn.mock.calls.length > 0);
    await settle();
    expect(startChatTurn).toHaveBeenCalledTimes(1);
    expect(startChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        session: { subject: 'ann', roles: ['user'] },
        chatId,
        kind: 'note',
        text: expect.stringContaining('Task wait finished'),
      })
    );
    expect(startChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('Result: Found it') })
    );
    expect(await getTaskWait(chatId)).toBeNull();
    expect(await wakeIfReady(chatId)).toBe(false);
  });

  it('times out at its deadline', async () => {
    const opened: string[] = [];
    const open: OpenWakeTurn = async (input) => {
      opened.push(input.text);
      return { ok: true };
    };
    await call(TASK_TOOL_NAMES.create, { title: 'Slow', start: true });
    await call(TASK_TOOL_NAMES.wait, { timeout_minutes: 5 });
    expect(await wakeIfReady(chatId, { open })).toBe(false);
    const later = new Date(Date.now() + 6 * 60_000);
    expect(await wakeIfReady(chatId, { open, now: later })).toBe(true);
    expect(opened[0]).toContain('timed out');
  });

  it('chat_sleep ends the turn and wakes the chat when the time has passed, not before', async () => {
    const opened: string[] = [];
    const open: OpenWakeTurn = async (input) => {
      opened.push(input.text);
      return { ok: true };
    };
    const { result, text } = await call(TASK_TOOL_NAMES.sleep, { minutes: 4 });
    expect(endsTurn(result)).toBe(true);
    expect(text).toContain('Sleeping for 4 minutes');
    const wait = await getTaskWait(chatId);
    expect(wait?.taskIds).toEqual([]);
    expect(new Date(wait!.deadlineAt!).getTime() - Date.now()).toBeGreaterThan(3 * 60_000);
    expect(await wakeIfReady(chatId, { open })).toBe(false);
    expect(await wakeIfReady(chatId, { open, now: new Date(Date.now() + 5 * 60_000) })).toBe(true);
    expect(opened).toEqual([
      'Sleep finished: the time you asked to wait has passed. Carry on from here.',
    ]);
    expect(await getTaskWait(chatId)).toBeNull();
  });

  it('a sleep is not woken by a task finishing, and sleeps with tasks still open', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Mine to do', start: true });
    await call(TASK_TOOL_NAMES.sleep, { minutes: 2 });
    await call(TASK_TOOL_NAMES.complete, { task: 1 });
    await settle();
    expect(startChatTurn).not.toHaveBeenCalled();
    expect((await getTaskWait(chatId))?.taskIds).toEqual([]);
  });

  it('a sleep keeps what it is waiting for, sealed, for whoever holds the chat’s key', async () => {
    await call(TASK_TOOL_NAMES.sleep, { minutes: 4, reason: '  the staging\n pipeline ' });
    expect((await getTaskWait(chatId, cipher))?.reason).toBe('the staging pipeline');
    // Without the key the wait is still read, its reason withheld.
    expect((await getTaskWait(chatId))?.reason).toBeNull();
    const stored = await getDataStore().chatTasks.getWait(chatId);
    expect(stored?.reason).toBeTruthy();
    expect(stored?.reason).not.toContain('pipeline');
    // chat_task_wait's sleep takes one too; none given, none kept.
    await call(TASK_TOOL_NAMES.wait, { timeout_minutes: 2, reason: 'the deployment' });
    expect((await getTaskWait(chatId, cipher))?.reason).toBe('the deployment');
    await call(TASK_TOOL_NAMES.sleep, { minutes: 2 });
    expect((await getTaskWait(chatId, cipher))?.reason).toBeNull();
  });

  it('a long reason is cut to a line', async () => {
    await call(TASK_TOOL_NAMES.sleep, { minutes: 4, reason: 'x'.repeat(400) });
    const reason = (await getTaskWait(chatId, cipher))?.reason ?? '';
    expect(reason).toHaveLength(120);
    expect(reason.endsWith('…')).toBe(true);
  });

  it('the person wakes a sleeping chat early: a note says who, and the sleep is gone', async () => {
    const opened: string[] = [];
    const open: OpenWakeTurn = async (input) => {
      opened.push(input.text);
      return { ok: true };
    };
    await call(TASK_TOOL_NAMES.sleep, { minutes: 30 });
    expect(await wakeSleepNow(chatId, 'Ann Lee', { open })).toBe('woken');
    expect(opened).toEqual(['Sleep ended early: Ann Lee woke you. Carry on from here.']);
    expect(await getTaskWait(chatId)).toBeNull();
    expect(await wakeSleepNow(chatId, 'Ann Lee', { open })).toBe('not-asleep');
  });

  it('waking is for a sleep only: a chat waiting on tasks is left waiting', async () => {
    const open: OpenWakeTurn = jest.fn(async () => ({ ok: true as const }));
    await call(TASK_TOOL_NAMES.create, { title: 'Research', start: true });
    await call(TASK_TOOL_NAMES.wait, { tasks: [1] });
    expect(await wakeSleepNow(chatId, 'Ann Lee', { open })).toBe('not-asleep');
    expect(open).not.toHaveBeenCalled();
    expect(await getTaskWait(chatId)).not.toBeNull();
  });

  it('a wake while a reply is under way leaves the sleep, reason and all, to end at its time', async () => {
    const open: OpenWakeTurn = async () => ({ ok: false, running: true });
    await call(TASK_TOOL_NAMES.sleep, { minutes: 30, reason: 'the pipeline' });
    const before = await getTaskWait(chatId, cipher);
    expect(await wakeSleepNow(chatId, 'Ann Lee', { open })).toBe('running');
    expect(await getTaskWait(chatId, cipher)).toEqual(before);
  });

  it('the chat’s background reads its sleep with the reason, and nothing when it is awake', async () => {
    expect(await chatBackground(chatId, cipher)).toEqual({ agents: [], sleep: null, watches: [] });
    await call(TASK_TOOL_NAMES.sleep, { minutes: 4, reason: 'the pipeline' });
    const asleep = await chatBackground(chatId, cipher);
    expect(asleep.sleep?.reason).toBe('the pipeline');
    expect(new Date(asleep.sleep!.deadlineAt).getTime()).toBeGreaterThan(Date.now());
    // A wait on tasks is not a sleep: the tasks dialog says what it waits on.
    await call(TASK_TOOL_NAMES.create, { title: 'Research', start: true });
    await call(TASK_TOOL_NAMES.wait, { tasks: [1] });
    expect((await chatBackground(chatId, cipher)).sleep).toBeNull();
  });

  it('chat_sleep must be told how long', async () => {
    const { result, text } = await call(TASK_TOOL_NAMES.sleep, {});
    expect(endsTurn(result)).toBe(false);
    expect(text).toContain('minutes');
    expect(await getTaskWait(chatId)).toBeNull();
  });

  it('chat_task_wait with no task to watch sleeps for timeout_minutes; without one it is refused', async () => {
    const refused = await call(TASK_TOOL_NAMES.wait, {});
    expect(endsTurn(refused.result)).toBe(false);
    expect(refused.text).toContain('give timeout_minutes');
    expect(await getTaskWait(chatId)).toBeNull();

    const slept = await call(TASK_TOOL_NAMES.wait, { timeout_minutes: 1 });
    expect(endsTurn(slept.result)).toBe(true);
    expect(slept.text).toContain('Sleeping for 1 minute.');
    expect((await getTaskWait(chatId))?.taskIds).toEqual([]);

    // Open tasks, but none named: a sleep all the same.
    await call(TASK_TOOL_NAMES.create, { title: 'Still open', start: true });
    const named = await call(TASK_TOOL_NAMES.wait, { tasks: [], timeout_minutes: 3 });
    expect(named.text).toContain('Sleeping for 3 minutes');
    expect((await getTaskWait(chatId))?.taskIds).toEqual([]);
  });

  it('a chat mid-turn keeps its wait for that turn’s end', async () => {
    startChatTurn.mockResolvedValue(err('ALREADY_RUNNING'));
    await call(TASK_TOOL_NAMES.create, { title: 'Work', start: true });
    await call(TASK_TOOL_NAMES.wait, {});
    await call(TASK_TOOL_NAMES.complete, { task: 1 });
    await eventually(() => startChatTurn.mock.calls.length > 0);
    await settle();
    expect(startChatTurn).toHaveBeenCalledTimes(1);
    expect(await getTaskWait(chatId)).not.toBeNull();
    // The turn ended (start-turn.ts looks again): now it wakes.
    startChatTurn.mockResolvedValue(ok({ turnId: 'turn-3' }));
    expect(await wakeIfReady(chatId)).toBe(true);
  });

  it('cancel calls a sleep off too', async () => {
    await call(TASK_TOOL_NAMES.sleep, { minutes: 10 });
    const { text } = await call(TASK_TOOL_NAMES.wait, { cancel: true });
    expect(text).toBe('Wait removed.');
    expect(await getTaskWait(chatId)).toBeNull();
  });

  it('cancel removes the wait without waking', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Work', start: true });
    await call(TASK_TOOL_NAMES.wait, {});
    const { text } = await call(TASK_TOOL_NAMES.wait, { cancel: true });
    expect(text).toBe('Wait removed.');
    expect(await getTaskWait(chatId)).toBeNull();
    expect(startChatTurn).not.toHaveBeenCalled();
  });
});

describe('a helper bot on a task', () => {
  const done = (text: string): LlmResponse => ({
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    usage: { inputTokens: 3, outputTokens: 2 },
  });
  function llmReplying(replies: LlmResponse[]): ResolvedLlm {
    let index = 0;
    const provider: LlmProvider = {
      async complete() {
        const reply = replies[Math.min(index, replies.length - 1)];
        index += 1;
        return ok(reply);
      },
    };
    return {
      provider,
      modelConfigId: MODEL_CONFIG,
      providerName: 'anthropic',
      model: 'claude-x',
      maxOutputTokens: 4096,
    };
  }
  const delegate = () =>
    chatDelegateTool({
      surface: { tools: [], discoverable: [], readOnlyTools: new Set(), mcp: null },
      localTools: [
        {
          def: {
            name: 'chat_read_attachment',
            description: 'read',
            inputSchema: { type: 'object' },
          },
          readOnly: true,
          async execute() {
            return { content: [{ type: 'text', text: 'file' }], isError: false, meta: {} };
          },
        },
      ],
    })!;

  it('records its steps as subtasks, and its report completes the task', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Summarise the file' });
    const llm = llmReplying([
      {
        content: [
          {
            type: 'tool_use',
            id: 's1',
            name: TASK_TOOL_NAMES.create,
            input: { title: 'Read the file', parent: 1 },
          },
        ],
        stopReason: 'tool_use',
        usage: { inputTokens: 1, outputTokens: 1 },
      },
      done('The file is about the roadmap.'),
    ]);
    const result = await delegate().execute(
      { task: 'Summarise the file', task_id: 1 },
      context({ llm, toolUseId: 'd1' })
    );
    expect(result.isError).toBe(false);
    const tasks = await listTasks(chatId, cipher);
    expect(tasks.map((task) => [task.number, task.status, task.createdBy])).toEqual([
      [1, 'completed', 'assistant'],
      // Left open by the sub-agent: it ends with the task.
      [2, 'cancelled', 'subagent'],
    ]);
    // The report itself, without the run's counts above it.
    expect(tasks[0].result).toBe('The file is about the roadmap.');
  });

  it('in the background, returns at once and completes the task when it reports, holding the turn open meanwhile', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Look into it' });
    let release: (value: LlmResponse) => void = () => {};
    const llm: ResolvedLlm = {
      ...llmReplying([]),
      provider: {
        complete: () =>
          new Promise((resolve) => {
            release = (reply) => resolve(ok(reply));
          }),
      },
    };
    const holds: string[] = [];
    const result = await delegate().execute(
      { task: 'Look into it', task_id: '#1', background: true },
      context({
        llm,
        toolUseId: 'd1',
        holdTurn: () => {
          holds.push('held');
          return () => holds.push('released');
        },
      })
    );
    expect(result.content[0]).toMatchObject({ type: 'text' });
    expect(result.isError).toBe(false);
    expect((await listTasks(chatId, cipher))[0].status).toBe('in_progress');
    expect(holds).toEqual(['held']);
    release(done('Nothing alarming.'));
    await eventually(() => holds.length >= 2);
    expect(holds).toEqual(['held', 'released']);
    const [settled] = await listTasks(chatId, cipher);
    expect(settled.status).toBe('completed');
    expect(settled.result).toBe('Nothing alarming.');
  });

  it('a background helper bot shows behind the chat, by its task, while it works — a foreground one never does', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Look into it' });
    await call(TASK_TOOL_NAMES.create, { title: 'A quick check' });
    let release: (value: LlmResponse) => void = () => {};
    const held: ResolvedLlm = {
      ...llmReplying([]),
      provider: {
        complete: () =>
          new Promise((resolve) => {
            release = (reply) => resolve(ok(reply));
          }),
      },
    };
    const turnId = await getDataStore().chatThreads.createTurn({
      chatId,
      kind: 'chat',
      llmModelId: null,
      thinkingBudget: null,
      runner: null,
    });
    const subagents = createSubagentRecorder({ chatId, turnId, cipher }, () => {});
    let finished = false;
    await delegate().execute(
      { task: 'Go through the logs for anything alarming', task_id: '#1', background: true },
      context({ llm: held, toolUseId: 'd-bg', subagents, holdTurn: () => () => (finished = true) })
    );
    // A foreground one, waited on: it has reported by the time its call answers.
    await delegate().execute(
      { task: 'Check one thing', task_id: 2 },
      context({ llm: llmReplying([done('Fine.')]), toolUseId: 'd-fg', subagents })
    );
    await eventually(async () => (await chatBackground(chatId, cipher)).agents.length > 0);
    const working = await chatBackground(chatId, cipher);
    expect(working.agents).toHaveLength(1);
    expect(working.agents[0]).toMatchObject({
      toolUseId: 'd-bg',
      taskNumber: 1,
      title: 'Look into it',
      status: 'running',
      readOnly: true,
    });
    release(done('Nothing alarming.'));
    await eventually(() => finished);
    // Told of a while longer, so its card in the thread can say how it ended.
    expect((await chatBackground(chatId, cipher)).agents).toMatchObject([
      { toolUseId: 'd-bg', status: 'completed', finishedAt: expect.any(String) },
    ]);
  });

  it('a background helper bot needs a task, and a finished task is not handed out again', async () => {
    const llm = llmReplying([done('x')]);
    const none = await delegate().execute({ task: 'x', background: true }, context({ llm }));
    expect(none.isError).toBe(true);
    await call(TASK_TOOL_NAMES.create, { title: 'Old' });
    await call(TASK_TOOL_NAMES.complete, { task: 1 });
    const finished = await delegate().execute({ task: 'x', task_id: 1 }, context({ llm }));
    // It says how to try again, so the assistant does not retry the same number.
    expect(finished.content[0]?.text).toBe(
      '#1 is already completed, and a finished task does not reopen: to try again, create a new task with chat_task_create and pass its number as task_id.'
    );
  });
});

describe('a code space’s helper bot handed a task', () => {
  const report = (text: string): LlmResponse => ({
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    usage: { inputTokens: 3, outputTokens: 2 },
  });
  /** A model whose one reply is held until the test lets it go. */
  function heldModel() {
    let release: (value: LlmResponse) => void = () => {};
    const llm: ResolvedLlm = {
      provider: {
        complete: () =>
          new Promise((resolve) => {
            release = (reply) => resolve(ok(reply));
          }),
      },
      modelConfigId: MODEL_CONFIG,
      providerName: 'anthropic',
      model: 'claude-x',
      maxOutputTokens: 4096,
    };
    return { llm, release: (reply: LlmResponse) => release(reply) };
  }
  function worktrees(reason?: string) {
    const closed: string[] = [];
    const checkout: OpenSubagentCheckout = async (_context, key) =>
      reason
        ? { ok: false, reason }
        : {
            ok: true,
            checkout: {
              tools: [],
              branch: 'renkei/abc-sub-d1',
              from: 'renkei/abc',
              async close() {
                closed.push(key);
                return 'Merge renkei/abc-sub-d1.';
              },
            },
          };
    return { checkout, closed };
  }

  it('in the background, answers at once so the orchestrator carries on, and its report and branch land on the task', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Build the parser' });
    const { llm, release } = heldModel();
    const { checkout, closed } = worktrees();
    const holds: string[] = [];
    const started = await codeDelegateTool([], { checkout }).execute(
      { task: 'Build the parser', task_id: 1, background: true },
      context({
        llm,
        toolUseId: 'd1',
        holdTurn: () => {
          holds.push('held');
          return () => holds.push('released');
        },
      })
    );
    // The call is back while the sub-agent has not said a word.
    expect(started.isError).toBe(false);
    expect(started.content[0]).toMatchObject({
      text: expect.stringContaining('Started a background helper bot on #1'),
    });
    expect((await listTasks(chatId, cipher))[0].status).toBe('in_progress');
    expect(closed).toEqual([]);

    release(report('The parser is built.'));
    await eventually(() => holds.length === 2);
    expect(holds).toEqual(['held', 'released']);
    expect(closed).toEqual(['d1']);
    const [task] = await listTasks(chatId, cipher);
    expect(task.status).toBe('completed');
    expect(task.result).toContain('The parser is built.');
    expect(task.result).toContain('Merge renkei/abc-sub-d1.');
  });

  it('is not started in the background without a task, in the chat’s own checkout, or when no worktree can be made', async () => {
    const { llm } = heldModel();
    const { checkout } = worktrees();
    const tool = codeDelegateTool([], { checkout });
    const noTask = await tool.execute({ task: 'x', background: true }, context({ llm }));
    expect(noTask.content[0]).toMatchObject({ text: expect.stringContaining('needs a task') });

    await call(TASK_TOOL_NAMES.create, { title: 'Piece' });
    const inPlace = await tool.execute(
      { task: 'x', task_id: 1, background: true, inPlace: true },
      context({ llm })
    );
    expect(inPlace.isError).toBe(true);

    const none = await codeDelegateTool([], {
      checkout: worktrees('this checkout is not on a branch right now.').checkout,
    }).execute({ task: 'x', task_id: 1, background: true }, context({ llm }));
    expect(none.content[0]).toMatchObject({
      text: expect.stringContaining('not on a branch right now'),
    });
    // Refused before the task was touched.
    expect((await listTasks(chatId, cipher))[0].status).toBe('pending');
  });

  it('is stopped when its task is cancelled under it', async () => {
    await call(TASK_TOOL_NAMES.create, { title: 'Long job' });
    const [task] = await listTasks(chatId, cipher);
    let stopped = false;
    startInBackground(
      context(),
      task,
      (running) =>
        new Promise((resolve) => {
          running.signal?.addEventListener('abort', () => {
            stopped = true;
            resolve({ content: [{ type: 'text', text: 'Stopped.' }], isError: true, meta: {} });
          });
        }),
      5
    );
    await call(TASK_TOOL_NAMES.cancel, { task: 1 });
    for (let i = 0; i < 100 && !stopped; i += 1) await new Promise((r) => setTimeout(r, 5));
    expect(stopped).toBe(true);
    // The person's cancel stands; the stopped run does not overwrite it.
    expect((await listTasks(chatId, cipher))[0].status).toBe('cancelled');
  });
});
