/**
 * A background tool script whose process died, on a test database: it is
 * started again when that is safe, and otherwise left as interrupted
 * with its task told what was kept and how to go on.
 */

jest.mock('./chat-keys', () => ({
  cipherAsOwner: jest.fn(async () =>
    jest.requireActual('./content-crypto').resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    })
  ),
  chatCipherById: jest.fn(),
}));
jest.mock('./store', () => ({
  getChatRow: jest.fn(async (id: string) => ({ id, ownerSubject: 'ann' })),
}));
jest.mock('./start-turn', () => ({ startChatTurn: jest.fn(), runTurnToolAgain: jest.fn() }));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { TOOL_SCRIPT_MAX_RESUMES } from '@renkei/sandbox-client';
import { resourceCipher } from './content-crypto';
import { insertMessage } from './messages';
import { interruptedScriptResult, pickUpLostScript, whyNotPickedUp } from './script-recovery';
import { SUBAGENT_IDLE_SECONDS, interruptLostSubagentRuns } from './subagent-recovery';
import { createSubagentRun, getSubagentRunByCall } from './subagent-runs';
import { changeTask, createTask, listTasks } from './tasks/store';

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});

useTestDataStore();

let CHAT: string;
let TURN: string;

beforeEach(async () => {
  CHAT = await getDataStore().chats.create({
    ownerSubject: 'ann',
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
  TURN = await getDataStore().chatThreads.createTurn({
    chatId: CHAT,
    kind: 'chat',
    llmModelId: null,
    thinkingBudget: null,
    runner: null,
  });
  await getDataStore().chatThreads.finishTurn(TURN, {
    status: 'completed',
    error: null,
    iterations: 1,
    inputTokens: 0,
    outputTokens: 0,
  });
});

const later = (seconds: number) => new Date(Date.now() + seconds * 1000);

/** A background script on task #1 whose run was started, with `steps` of it kept. */
async function script(toolUseId: string, steps: string[] = []) {
  await createTask(CHAT, cipher, { title: 'Sweep the year', createdBy: 'assistant' }, new Date());
  await changeTask(CHAT, cipher, 1, { status: 'in_progress' }, new Date());
  await insertMessage({
    chatId: CHAT,
    turnId: TURN,
    role: 'assistant',
    kind: 'assistant',
    status: 'complete',
    blocks: [
      {
        type: 'tool_use',
        id: toolUseId,
        name: 'execute_tools',
        input: { summary: 'Sweep', code: 'return 1', task_id: 1, background: true },
      },
    ],
    cipher,
  });
  await createSubagentRun({
    chatId: CHAT,
    turnId: TURN,
    toolUseId,
    task: 'Sweep',
    instructions: null,
    readOnly: false,
    maxSteps: 1,
    model: null,
    cipher,
  });
  const run = await getDataStore().toolScriptRuns.create({
    owner: { chatId: CHAT },
    callId: toolUseId,
    spec: 'sealed',
    deadlineAt: later(3600),
  });
  for (const key of steps) {
    await getDataStore().toolScriptRuns.saveCheckpoint(run.id, {
      key,
      name: key,
      value: 'sealed',
      bytes: 1,
    });
  }
  return run;
}

describe('whether a script that lost its process is started again', () => {
  const run = { status: 'running' as const, unsafe: false, resumes: 0, deadlineAt: later(600) };
  it('is, when nothing stands against it', () => {
    expect(whyNotPickedUp(run, new Date())).toBeNull();
  });
  it('is not when it changed something no finished step covers', () => {
    expect(whyNotPickedUp({ ...run, unsafe: true }, new Date())).toContain('change twice');
  });
  it('is not past its time, nor once it has been picked up often enough', () => {
    expect(whyNotPickedUp(run, later(601))).toBe('its time was up');
    expect(whyNotPickedUp({ ...run, resumes: TOOL_SCRIPT_MAX_RESUMES }, new Date())).toContain(
      `${TOOL_SCRIPT_MAX_RESUMES} times`
    );
  });
});

describe('a background script that lost its process', () => {
  it('is started again for its call, and neither it nor its task is ended', async () => {
    await script('tu-s1', ['Finding']);
    const started: unknown[] = [];
    const ended = await interruptLostSubagentRuns(later(SUBAGENT_IDLE_SECONDS + 30), (lost, now) =>
      pickUpLostScript(lost, now, async (call) => {
        started.push(call);
        return null;
      })
    );
    expect(ended).toBe(0);
    expect(started).toEqual([{ chatId: CHAT, turnId: TURN, toolUseId: 'tu-s1' }]);
    expect((await listTasks(CHAT, cipher))[0].status).toBe('in_progress');
  });

  it('that changed something mid-step is left, and its task says what was kept and how to go on', async () => {
    const run = await script('tu-s2', ['Finding', 'Reading']);
    await getDataStore().toolScriptRuns.update(run.id, { unsafe: true });
    const start = jest.fn(async () => null);
    const ended = await interruptLostSubagentRuns(later(SUBAGENT_IDLE_SECONDS + 30), (lost, now) =>
      pickUpLostScript(lost, now, start)
    );
    expect(ended).toBe(1);
    expect(start).not.toHaveBeenCalled();
    expect((await getSubagentRunByCall(CHAT, 'tu-s2', cipher))?.status).toBe('interrupted');
    expect((await getDataStore().toolScriptRuns.find(run.id))?.status).toBe('interrupted');
    const [task] = await listTasks(CHAT, cipher);
    expect(task.status).toBe('failed');
    expect(task.result).toContain('could make that change twice');
    expect(task.result).toContain('2 finished steps are kept');
    expect(task.result).toContain(`resume: "${run.id}"`);
  });

  it('that could not be started is left the same way, with nothing kept to go on from', async () => {
    await script('tu-s3');
    await interruptLostSubagentRuns(later(SUBAGENT_IDLE_SECONDS + 30), (lost, now) =>
      pickUpLostScript(lost, now, async () => 'its chat no longer offers scripts')
    );
    const [task] = await listTasks(CHAT, cipher);
    expect(task.status).toBe('failed');
    expect(task.result).toContain('its chat no longer offers scripts');
    expect(task.result).toContain('Nothing of it was kept');
  });

  it('a helper bot’s run is none of this', async () => {
    expect(
      await pickUpLostScript({ chatId: CHAT, turnId: TURN, toolUseId: 'tu-none' }, new Date())
    ).toEqual({ kind: 'none' });
  });
});

describe('a script its reply was waiting on when the process went', () => {
  it('is answered with the steps kept and the id to go on from', async () => {
    const run = await script('tu-s4', ['Finding']);
    const told = await interruptedScriptResult(CHAT, 'tu-s4');
    expect(told).toContain('1 finished step is kept');
    expect(told).toContain(`resume: "${run.id}"`);
    expect((await getDataStore().toolScriptRuns.find(run.id))?.status).toBe('interrupted');
  });

  it('with nothing kept, or no script at all, is answered as any interrupted call', async () => {
    await script('tu-s5');
    expect(await interruptedScriptResult(CHAT, 'tu-s5')).toBeNull();
    expect(await interruptedScriptResult(CHAT, 'tu-none')).toBeNull();
  });
});
