/**
 * A machine's promises, on a test database: a turn's call waits for the
 * machine and reads its answer back under the chat's key; Stop and a
 * deadline give the call up and tell the machine; a machine that went
 * away refuses what was in flight; and a turn that starts with nobody
 * connected has no code tools and says why.
 */

import { randomUUID } from 'node:crypto';
import { isRecord, isString } from '@renkei/guards';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { resourceCipher } from '@/lib/chat/content-crypto';
import type { LocalToolContext } from '@/lib/chat/local-tools';
import { getProjectRow } from '@/lib/chat/projects';
import { settle } from '@/lib/test-support/fake-clock';
import { answerMachineCall, callMachine, connectedMachine, onWake } from './machine';
import { machineToolNames, machineTools, machineWaitMs } from './tools';
import { localCodeContext, machineToolsRefusal } from './turn';

const ADA = 'machine-ada';
const cipher = resourceCipher({ id: randomUUID(), key: Buffer.alloc(32, 7) });

async function world() {
  const store = getDataStore();
  const projectId = await store.chatProjects.create({
    ownerSubject: ADA,
    name: 'on my machine',
    description: null,
    toolConfig: null,
    local: true,
  });
  const chatId = await store.chats.create({
    ownerSubject: ADA,
    projectId,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: true,
  });
  const connection = randomUUID();
  const machine = await store.codeMachines.connect({
    projectId,
    subject: ADA,
    label: 'laptop',
    root: '/home/ada/site',
    connection,
    sendsQueue: true,
    now: new Date(),
  });
  return { projectId, chatId, machine, connection };
}

/** The CLI's side: the next call the machine is handed, opened as its stream opens it. */
async function nextCall(machineId: string) {
  const store = getDataStore().codeMachines;
  for (;;) {
    const [call] = await store.claimCalls(machineId, new Date());
    if (call) {
      const input: unknown = JSON.parse(cipher.open(call.input));
      return { ...call, input };
    }
    await new Promise<void>((resolve) => {
      const off = onWake(machineId, () => {
        off();
        resolve();
      });
    });
  }
}

const text = (result: { content: unknown[] }) => {
  const [first] = result.content;
  return isRecord(first) && isString(first.text) ? first.text : '';
};

describe('a local code project’s machine', () => {
  afterEach(() => {
    jest.useRealTimers();
  });
  useTestDataStore();

  it('runs a call on the machine and gives the turn its answer', async () => {
    const { chatId, machine } = await world();
    const asked = callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_read_file',
      input: { path: 'README.md' },
      waitMs: 5_000,
    });
    const call = await nextCall(machine.id);
    expect(call).toMatchObject({ chatId, tool: 'code_read_file', input: { path: 'README.md' } });
    // In flight, the row holds ciphertext, not the file's text. It is read
    // the moment the answer wakes the call, before the waiting turn can:
    // read after the answer returns, the turn may already have taken the
    // row and deleted it.
    let inFlight: Promise<string | null | undefined> | null = null;
    const stopListening = onWake(call.id, () => {
      inFlight ??= getDataStore()
        .codeMachines.getCall(call.id)
        .then((row) => row?.result);
    });
    const answered = await answerMachineCall({
      machine,
      callId: call.id,
      cipher,
      text: 'README.md — lines 1-1 of 1\n1\thello',
      isError: false,
    });
    stopListening();
    expect(answered).toBe(true);
    const stored = await inFlight;
    expect(stored).toEqual(expect.any(String));
    expect(stored).not.toContain('hello');

    const result = await asked;
    expect(result.isError).toBe(false);
    expect(text(result)).toContain('hello');
    // Read, the call is gone: the transcript keeps it from here.
    expect(await getDataStore().codeMachines.getCall(call.id)).toBeNull();
  });

  it('passes on a failure as the machine worded it', async () => {
    const { chatId, machine } = await world();
    const asked = callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_run',
      input: { command: 'pnpm test' },
      waitMs: 5_000,
    });
    const call = await nextCall(machine.id);
    await answerMachineCall({ machine, callId: call.id, cipher, text: 'exit 1', isError: true });
    expect(await asked).toMatchObject({ isError: true, content: [{ text: 'exit 1' }] });
  });

  it('gives a call up on Stop, tells the machine, and takes no answer after', async () => {
    const { chatId, machine } = await world();
    const stop = new AbortController();
    const asked = callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_run',
      input: { command: 'sleep 600' },
      waitMs: 60_000,
      signal: stop.signal,
    });
    const call = await nextCall(machine.id);
    stop.abort();
    const result = await asked;
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Stopped');
    expect(
      await answerMachineCall({ machine, callId: call.id, cipher, text: 'late', isError: false })
    ).toBe(false);
    // What the stream sends down as `cancel`.
    expect(await getDataStore().codeMachines.takeCanceled(machine.id)).toEqual([call.id]);
  });

  it('gives a call up when the machine does not answer in time', async () => {
    const { chatId, machine } = await world();
    const result = await callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_ls',
      input: {},
      waitMs: 30,
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('did not answer in time');
  });

  it('refuses what was in flight when the machine goes away', async () => {
    const { chatId, machine, connection } = await world();
    // Nothing wakes the call when its machine goes: it finds out at its
    // next look, a second on, which the fake clock brings at once.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const asked = callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_ls',
      input: {},
      waitMs: 60_000,
    });
    await nextCall(machine.id);
    await getDataStore().codeMachines.disconnect(machine.id, connection, new Date());
    const result = await settle(asked);
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('no longer connected');
  });

  it('hands a call out again to the stream that takes the machine over', async () => {
    const { projectId, chatId, machine } = await world();
    const asked = callMachine({
      machine,
      chatId,
      cipher,
      tool: 'code_ls',
      input: {},
      waitMs: 5_000,
    });
    const first = await nextCall(machine.id);
    // The line dropped before the CLI answered; it connects again.
    const again = await getDataStore().codeMachines.connect({
      projectId,
      subject: ADA,
      label: 'laptop',
      root: '/home/ada/site',
      connection: randomUUID(),
      sendsQueue: true,
      now: new Date(),
    });
    expect(again.id).toBe(machine.id);
    const second = await nextCall(machine.id);
    expect(second.id).toBe(first.id);
    await answerMachineCall({ machine, callId: second.id, cipher, text: 'src/', isError: false });
    expect(text(await asked)).toBe('src/');
  });

  it('is connected only while its stream is seen, and only for the person whose it is', async () => {
    const { projectId, machine, connection } = await world();
    expect((await connectedMachine(projectId, ADA))?.label).toBe('laptop');
    expect(await connectedMachine(projectId, 'machine-bob')).toBeNull();
    await getDataStore().codeMachines.touch(machine.id, connection, new Date(Date.now() - 60_000));
    expect(await connectedMachine(projectId, ADA)).toBeNull();
  });

  it('gives a turn the code tools bound to the machine, and says where it works', async () => {
    const { projectId } = await world();
    const project = await getProjectRow(projectId);
    if (!project) throw new Error('no project');
    const context = await localCodeContext(project, ADA);
    const names = context.tools.map((tool) => tool.def.name);
    expect(names).toEqual(machineToolNames());
    // Files, commands and git; nothing that only a sandbox has.
    expect(names).toEqual(
      expect.arrayContaining(['code_read_file', 'code_run', 'code_git_status', 'code_git_push'])
    );
    expect(names).toHaveLength(21);
    expect(
      names.filter((name) => /clone|preview|service|delegate|env|sparse|cleanup/.test(name))
    ).toEqual([]);
    expect(context.prompt).toMatchObject({
      ready: true,
      machine: { label: 'laptop', root: '/home/ada/site' },
    });
    expect(context.prelude).toBeNull();
  });

  it('gives a turn no code tools when nobody is connected, and refuses a call with the reason', async () => {
    const { projectId } = await world();
    const project = await getProjectRow(projectId);
    if (!project) throw new Error('no project');
    const context = await localCodeContext(project, 'machine-bob');
    expect(context.tools).toEqual([]);
    expect(context.prompt).toMatchObject({ ready: false, machine: null });
    const refusal = machineToolsRefusal();
    expect(refusal.get('code_run')).toContain('no machine is connected');
    expect(refusal.has('jira_search')).toBe(false);
  });

  it('reads on the machine in read-only mode and changes nothing there', async () => {
    const { chatId, machine } = await world();
    const tools = new Map(machineTools(machine).map((tool) => [tool.def.name, tool]));
    const context: LocalToolContext = {
      subject: ADA,
      chatId,
      cipher,
      projectId: machine.projectId,
      readOnly: true,
    };
    const refused = await tools
      .get('code_write_file')
      ?.execute({ path: 'a', content: 'b' }, context);
    expect(refused).toMatchObject({ isError: true });
    expect(await getDataStore().codeMachines.claimCalls(machine.id, new Date())).toEqual([]);
    expect(tools.get('code_grep')?.readOnly).toBe(true);
    expect(tools.get('code_run')?.readOnly).toBeUndefined();
    expect(tools.get('code_git_status')?.readOnly).toBe(true);
    expect(tools.get('code_git_commit')?.readOnly).toBeUndefined();
  });

  it('runs git on the machine under a code project’s own names and inputs', async () => {
    const { chatId, machine } = await world();
    const commit = machineTools(machine).find((tool) => tool.def.name === 'code_git_commit');
    if (!commit) throw new Error('no commit tool');
    const context: LocalToolContext = {
      subject: ADA,
      chatId,
      cipher,
      projectId: machine.projectId,
      readOnly: false,
    };
    const asked = commit.execute({ message: 'Fix the login' }, context);
    const call = await nextCall(machine.id);
    expect(call).toMatchObject({ tool: 'code_git_commit', input: { message: 'Fix the login' } });
    await answerMachineCall({ machine, callId: call.id, cipher, text: 'abc1234', isError: false });
    expect(await asked).toMatchObject({ isError: false, content: [{ text: 'abc1234' }] });
  });

  it('waits on a command for as long as the command was given, and a little more', () => {
    expect(machineWaitMs('code_read_file', {})).toBe(100_000);
    expect(machineWaitMs('code_run', {})).toBe(150_000);
    expect(machineWaitMs('code_run', { timeoutSeconds: 400 })).toBe(430_000);
    expect(machineWaitMs('code_run', { timeoutSeconds: 99_999 })).toBe(630_000);
  });
});
