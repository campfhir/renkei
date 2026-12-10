/**
 * A send's id (chat_turns.send_id), on the memory store: a send retried
 * after its answer was lost is answered with the turn it opened, and
 * nothing is posted twice. The check sits right after the access
 * decision, before anything that could refuse a new turn.
 */

jest.mock('./access', () => ({
  resolveChatAccess: jest.fn(async (_subject: string, chatId: string) => ({
    role: 'owner',
    chat: { id: chatId, title: 'A chat' },
  })),
}));
jest.mock('next/server', () => ({ after: jest.fn() }));

import { createMemoryDataStore, getDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { startCompactionTurn } from './compaction';
import { MAX_RUNNING_TURNS_PER_SUBJECT, sendIdOf, startChatTurn } from './start-turn';

const ME = 'send-id-me';
const SEND = '0f8a2c1e-1111-4a2b-8c3d-000000000001';
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- only the subject is read on these paths
const session = { subject: ME, roles: [] } as Parameters<typeof startChatTurn>[0]['session'];

async function newChat(): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: ME,
    projectId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
    temporary: false,
  });
}

/** A turn a send with SEND opened, as start-turn writes it: the prompt row, then the reply's. */
async function sentOnce(chatId: string, kind = 'reply') {
  return getDataStore().chatThreads.openTurn({
    turn: { chatId, kind, llmModelId: null, thinkingBudget: null, runner: null, sendId: SEND },
    messages: [
      { role: 'user', kind: 'prompt', status: 'complete', content: 'sealed prompt' },
      { role: 'assistant', kind: 'assistant', status: 'streaming', content: 'sealed reply' },
    ],
  });
}

describe('a send’s id', () => {
  beforeEach(() => registerDataStore(createMemoryDataStore()));
  afterEach(() => resetDataStore());

  it('answers a retry with the turn it opened, while that reply still runs', async () => {
    const chatId = await newChat();
    const first = await sentOnce(chatId);
    const again = await startChatTurn({ session, chatId, text: 'hello', sendId: SEND });
    expect(again).toEqual({
      ok: true,
      val: {
        turnId: first.turnId,
        userMessageId: first.messages[0]?.id,
        userMessageSeq: first.messages[0]?.seq,
        userMessageCreatedAt: first.messages[0]?.createdAt.toISOString(),
        assistantMessageId: first.messages[1]?.id,
      },
    });
    // Nothing was posted again.
    expect((await getDataStore().chatThreads.turnForSend(chatId, SEND))?.messages).toHaveLength(2);
  });

  it('answers a retry even when the person is at their running replies', async () => {
    const chatId = await newChat();
    const first = await sentOnce(chatId);
    for (let i = 1; i < MAX_RUNNING_TURNS_PER_SUBJECT; i++) {
      await getDataStore().chatThreads.createTurn({
        chatId: await newChat(),
        kind: 'reply',
        llmModelId: null,
        thinkingBudget: null,
        runner: null,
      });
    }
    const again = await startChatTurn({ session, chatId, text: 'hello', sendId: SEND });
    expect(again.ok && again.val.turnId).toBe(first.turnId);
  });

  it('is no replay in another chat, or with another id', async () => {
    const chatId = await newChat();
    const first = await sentOnce(chatId);
    const elsewhere = await startChatTurn({
      session,
      chatId: await newChat(),
      text: 'hello',
      sendId: SEND,
    });
    expect(elsewhere.ok && elsewhere.val.turnId === first.turnId).toBe(false);
    const another = await startChatTurn({
      session,
      chatId,
      text: 'hello',
      sendId: '0f8a2c1e-1111-4a2b-8c3d-000000000002',
    });
    expect(another.ok && another.val.turnId === first.turnId).toBe(false);
  });

  it('answers a retried /compact with the pass it started', async () => {
    const chatId = await newChat();
    const first = await getDataStore().chatThreads.createTurn({
      chatId,
      kind: 'compaction',
      llmModelId: null,
      thinkingBudget: null,
      runner: null,
      sendId: SEND,
    });
    const again = await startCompactionTurn({ session, chatId, sendId: SEND });
    expect(again).toEqual({ ok: true, val: { turnId: first } });
  });

  it('is a UUID, or none', () => {
    expect(sendIdOf(SEND.toUpperCase())).toBe(SEND);
    expect(sendIdOf('not-an-id')).toBeNull();
    expect(sendIdOf(42)).toBeNull();
    expect(sendIdOf(undefined)).toBeNull();
  });
});
