/**
 * A local turn's promises, on the memory store: the prompt the CLI sends
 * is stored in the chat and opens a turn nothing here runs; the machine
 * keeps it alive and hears of a Stop through its heartbeat; the machine
 * ends it; and a chat that is not in a local code project takes none of
 * this, as a local one takes no Send.
 */

jest.mock('@/lib/chat/access', () => ({
  resolveChatAccess: jest.fn(async (subject: string, chatId: string) => {
    const { getChatRow } =
      jest.requireActual<typeof import('@/lib/chat/store')>('@/lib/chat/store');
    const { resourceCipher } = jest.requireActual<typeof import('@/lib/chat/content-crypto')>(
      '@/lib/chat/content-crypto'
    );
    const chat = await getChatRow(chatId);
    if (!chat) return null;
    return {
      role: chat.ownerSubject === subject ? 'owner' : 'viewer',
      ownerSubject: chat.ownerSubject,
      via: chat.ownerSubject === subject ? 'owner' : 'grant',
      chat,
      cipher: resourceCipher({ id: chat.id, key: Buffer.alloc(32, 7) }),
    };
  }),
}));
jest.mock('next/server', () => ({ after: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { createMemoryDataStore, getDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { resolveChatAccess } from '@/lib/chat/access';
import { listMessages } from '@/lib/chat/messages';
import { startChatTurn } from '@/lib/chat/start-turn';
import { getTurn } from '@/lib/chat/turns';
import { finishLocalTurn, heartbeatLocalTurn, openLocalTurn } from './turn';

const ADA = 'local-turn-ada';
const BOB = 'local-turn-bob';
const session = { subject: ADA, roles: ['user'] };

async function project(local: boolean): Promise<string> {
  return getDataStore().chatProjects.create({
    ownerSubject: ADA,
    name: local ? 'on my machine' : 'in the sandbox',
    description: null,
    toolConfig: null,
    ...(local
      ? { local: true }
      : { repo: { provider: 'github', fullName: 'acme/site', branch: null } }),
  });
}

async function chatIn(projectId: string | null): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: ADA,
    projectId,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

async function localChat(): Promise<string> {
  return chatIn(await project(true));
}

async function thread(chatId: string) {
  const access = await resolveChatAccess(ADA, chatId);
  if (!access) throw new Error('no such chat');
  return listMessages(chatId, access.cipher);
}

describe('a local turn', () => {
  beforeEach(() => registerDataStore(createMemoryDataStore()));
  afterEach(() => resetDataStore());

  it('stores the prompt in the chat and opens a running turn of kind local', async () => {
    const chatId = await localChat();
    const opened = await openLocalTurn({ session, chatId, text: '  fix the failing test  ' });
    if (!opened.ok) throw new Error(opened.err.type);

    const rows = await thread(chatId);
    expect(rows.map((row) => [row.role, row.kind, row.status, row.turnId])).toEqual([
      ['user', 'prompt', 'complete', opened.val.turnId],
    ]);
    expect(rows[0]?.blocks).toEqual([{ type: 'text', text: 'fix the failing test' }]);
    expect(rows[0]?.id).toBe(opened.val.userMessageId);

    const turn = await getTurn(chatId, opened.val.turnId);
    expect(turn).toMatchObject({ kind: 'local', status: 'running' });
    // The chat is named from its first prompt, as from a first Send.
    expect((await getDataStore().chats.get(chatId))?.title).toBe('fix the failing test');
  });

  it('is not resumed by the sweep that picks up replies nobody is running', async () => {
    const chatId = await localChat();
    const opened = await openLocalTurn({ session, chatId, text: 'hello' });
    if (!opened.ok) throw new Error(opened.err.type);
    const claimed = await getDataStore().chatThreads.claimResumableTurns({
      staleSeconds: -1,
      maxResumes: 3,
      limit: 10,
    });
    expect(claimed).toEqual([]);
  });

  it('refuses an empty prompt, and a second prompt while one is being worked on', async () => {
    const chatId = await localChat();
    const empty = await openLocalTurn({ session, chatId, text: '   ' });
    expect(empty.ok ? null : empty.err.type).toBe('EMPTY');
    expect((await openLocalTurn({ session, chatId, text: 'one' })).ok).toBe(true);
    const second = await openLocalTurn({ session, chatId, text: 'two' });
    expect(second.ok ? null : second.err.type).toBe('ALREADY_RUNNING');
    expect(await thread(chatId)).toHaveLength(1);
  });

  it('is only the owner’s to drive, and only in a local code project', async () => {
    const chatId = await localChat();
    const stranger = await openLocalTurn({
      session: { subject: BOB, roles: ['user'] },
      chatId,
      text: 'hi',
    });
    expect(stranger.ok ? null : stranger.err.type).toBe('FORBIDDEN');
    const missing = await openLocalTurn({ session, chatId: randomUUID(), text: 'hi' });
    expect(missing.ok ? null : missing.err.type).toBe('NOT_FOUND');

    for (const elsewhere of [await chatIn(null), await chatIn(await project(false))]) {
      const refused = await openLocalTurn({ session, chatId: elsewhere, text: 'hi' });
      expect(refused.ok ? null : refused.err.type).toBe('NOT_LOCAL');
      expect(await thread(elsewhere)).toEqual([]);
    }
  });

  it('takes no Send: a reply cannot be started here in a local chat', async () => {
    const chatId = await localChat();
    const sent = await startChatTurn({ session, chatId, text: 'hello' });
    expect(sent.ok ? null : sent.err.type).toBe('LOCAL');
    expect(await thread(chatId)).toEqual([]);
  });

  it('a heartbeat records what the machine is doing and reports a Stop pressed in the browser', async () => {
    const chatId = await localChat();
    const opened = await openLocalTurn({ session, chatId, text: 'run the tests' });
    if (!opened.ok) throw new Error(opened.err.type);
    const turnId = opened.val.turnId;

    const working = await heartbeatLocalTurn({ subject: ADA, chatId, turnId, stage: 'tool:run' });
    expect(working.ok && working.val).toEqual({ cancelRequested: false });
    expect((await getTurn(chatId, turnId))?.stage).toBe('tool:run');

    expect(await getDataStore().chatThreads.requestTurnCancel(chatId, turnId)).toBe(true);
    const stopped = await heartbeatLocalTurn({ subject: ADA, chatId, turnId, stage: null });
    expect(stopped.ok && stopped.val).toEqual({ cancelRequested: true });
  });

  it('ends as the machine reports it, and then takes the next prompt', async () => {
    const chatId = await localChat();
    const first = await openLocalTurn({ session, chatId, text: 'one' });
    if (!first.ok) throw new Error(first.err.type);
    const done = await finishLocalTurn({
      subject: ADA,
      chatId,
      turnId: first.val.turnId,
      outcome: 'completed',
      error: null,
    });
    expect(done.ok && done.val).toEqual({ status: 'completed' });
    expect(await getTurn(chatId, first.val.turnId)).toMatchObject({
      status: 'completed',
      error: null,
    });

    const second = await openLocalTurn({ session, chatId, text: 'two' });
    if (!second.ok) throw new Error(second.err.type);
    await finishLocalTurn({
      subject: ADA,
      chatId,
      turnId: second.val.turnId,
      outcome: 'failed',
      error: 'the model could not be reached',
    });
    expect(await getTurn(chatId, second.val.turnId)).toMatchObject({
      status: 'failed',
      error: 'the model could not be reached',
    });
    expect((await thread(chatId)).map((row) => row.blocks)).toEqual([
      [{ type: 'text', text: 'one' }],
      [{ type: 'text', text: 'two' }],
    ]);
  });

  it('a turn that has ended takes no heartbeat and no second ending', async () => {
    const chatId = await localChat();
    const opened = await openLocalTurn({ session, chatId, text: 'one' });
    if (!opened.ok) throw new Error(opened.err.type);
    const turnId = opened.val.turnId;
    await finishLocalTurn({ subject: ADA, chatId, turnId, outcome: 'canceled', error: null });

    const beat = await heartbeatLocalTurn({ subject: ADA, chatId, turnId, stage: 'model' });
    expect(beat.ok ? null : beat.err.type).toBe('NOT_RUNNING');
    const again = await finishLocalTurn({
      subject: ADA,
      chatId,
      turnId,
      outcome: 'completed',
      error: null,
    });
    expect(again.ok ? null : again.err.type).toBe('NOT_RUNNING');
    expect((await getTurn(chatId, turnId))?.status).toBe('canceled');
  });

  it('a reply turn of the same chat is not a local turn’s to end', async () => {
    const chatId = await localChat();
    const turnId = await getDataStore().chatThreads.createTurn({
      chatId,
      kind: 'reply',
      llmModelId: null,
      thinkingBudget: null,
      runner: null,
    });
    const ended = await finishLocalTurn({
      subject: ADA,
      chatId,
      turnId,
      outcome: 'completed',
      error: null,
    });
    expect(ended.ok ? null : ended.err.type).toBe('NOT_FOUND');
    expect((await getTurn(chatId, turnId))?.status).toBe('running');
  });
});
