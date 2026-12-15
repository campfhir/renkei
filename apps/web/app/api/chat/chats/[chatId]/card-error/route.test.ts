/**
 * A card that failed, told to the model (POST …/card-error), on a test
 * database: the note it becomes, when it opens the model's turn, and
 * when it writes nothing. The rules are card-errors.ts's (tested in
 * card-errors.test.ts); this holds the route and the store to them.
 *
 * Starting a turn reaches the model and the runner, which are not under
 * test: `startChatTurn` is replaced by one that writes the turn and its
 * note row the way it does, and finishes it, so turns can be counted.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/chat/chat-keys', () => ({ chatCipherById: jest.fn() }));
jest.mock('@/lib/chat/start-turn', () => ({ startChatTurn: jest.fn() }));

import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { insertMessage, listMessages } from '@/lib/chat/messages';
import { POST } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');
const { chatCipherById: mockChatCipher } = jest.requireMock<{ chatCipherById: jest.Mock }>(
  '@/lib/chat/chat-keys'
);
const { startChatTurn: mockStartChatTurn } = jest.requireMock<{ startChatTurn: jest.Mock }>(
  '@/lib/chat/start-turn'
);

const ME = 'alice';
const cipher = resourceCipher({ id: randomUUID(), key: randomBytes(32) });

useTestDataStore();

async function finished(turnId: string): Promise<void> {
  await getDataStore().chatThreads.finishTurn(turnId, {
    status: 'completed',
    error: null,
    iterations: 1,
    inputTokens: 0,
    outputTokens: 0,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: ME, roles: [] });
  mockChatCipher.mockResolvedValue(cipher);
  mockStartChatTurn.mockImplementation(async (input: { chatId: string; text: string }) => {
    const turnId = await getDataStore().chatThreads.createTurn({
      chatId: input.chatId,
      kind: 'reply',
      llmModelId: null,
      thinkingBudget: null,
      runner: null,
    });
    const note = await insertMessage({
      chatId: input.chatId,
      turnId,
      role: 'user',
      kind: 'decision',
      status: 'complete',
      blocks: [{ type: 'text', text: input.text }],
      cipher,
    });
    if (!note) throw new Error('note not written');
    await finished(turnId);
    return ok({
      turnId,
      userMessageId: note.id,
      userMessageSeq: note.seq,
      userMessageCreatedAt: note.createdAt.toISOString(),
      assistantMessageId: randomUUID(),
    });
  });
});

async function newChat(owner = ME): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: owner,
    spaceId: null,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

/** The person asks, and the model's reply shows a mockup; the mockup's call id. */
async function askAndShowMockup(chatId: string, ask = 'Sketch a signup form'): Promise<string> {
  const store = getDataStore();
  const turnId = await store.chatThreads.createTurn({
    chatId,
    kind: 'reply',
    llmModelId: null,
    thinkingBudget: null,
    runner: null,
  });
  const toolUseId = `toolu_${randomUUID()}`;
  const row = (input: Parameters<typeof insertMessage>[0]) => insertMessage(input);
  await row({
    chatId,
    turnId,
    role: 'user',
    kind: 'prompt',
    status: 'complete',
    cipher,
    blocks: [{ type: 'text', text: ask }],
  });
  await row({
    chatId,
    turnId,
    role: 'assistant',
    kind: 'assistant',
    status: 'complete',
    cipher,
    blocks: [
      {
        type: 'tool_use',
        id: toolUseId,
        name: 'chat_show_mockup',
        input: { title: 'Signup form', format: 'react', source: 'export default …' },
      },
    ],
  });
  await row({
    chatId,
    turnId,
    role: 'user',
    kind: 'tool_results',
    status: 'complete',
    cipher,
    blocks: [{ type: 'tool_result', toolUseId, content: 'Shown.' }],
  });
  await finished(turnId);
  return toolUseId;
}

function report(chatId: string, body: Record<string, unknown>): Promise<Response> {
  return POST(
    new NextRequest('http://test.local/card-error', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ chatId }) }
  );
}

async function notesOf(chatId: string): Promise<{ text: string; turned: boolean }[]> {
  return (await listMessages(chatId, cipher))
    .filter((row) => row.kind === 'decision')
    .map((row) => ({
      text: row.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join(''),
      turned: row.turnId !== null,
    }));
}

describe('POST card-error', () => {
  it('a mockup that throws leaves a note naming it, and the model’s turn opens on it', async () => {
    const chatId = await newChat();
    const toolUseId = await askAndShowMockup(chatId);

    const response = await report(chatId, { toolUseId, error: "TypeError: can't read 'map'" });

    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body.turn).not.toBeNull();
    expect(body.message).toMatchObject({ kind: 'decision', turnId: body.turn.turnId });
    const [note] = await notesOf(chatId);
    expect(note.turned).toBe(true);
    expect(note.text).toContain(`"Signup form" from chat_show_mockup (call ${toolUseId}) failed:`);
    expect(note.text).toContain("> TypeError: can't read 'map'");
  });

  it('the same error reported again — the chat opened later — writes nothing', async () => {
    const chatId = await newChat();
    const toolUseId = await askAndShowMockup(chatId);
    await report(chatId, { toolUseId, error: 'boom' });

    const again = await report(chatId, { toolUseId, error: 'boom' });

    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ message: null, turn: null });
    expect(await notesOf(chatId)).toHaveLength(1);
    expect(mockStartChatTurn).toHaveBeenCalledTimes(1);
  });

  it('a second failure before the person acts again is only noted; after they speak, it opens a turn', async () => {
    const chatId = await newChat();
    const first = await askAndShowMockup(chatId);
    await report(chatId, { toolUseId: first, error: 'first' });

    const second = await report(chatId, { toolUseId: first, error: 'second' });
    expect(second.status).toBe(200);
    expect((await second.json()).turn).toBeNull();
    expect(mockStartChatTurn).toHaveBeenCalledTimes(1);

    const next = await askAndShowMockup(chatId, 'Still broken, try again');
    const third = await report(chatId, { toolUseId: next, error: 'third' });
    expect(third.status).toBe(202);
    expect((await notesOf(chatId)).map((note) => note.turned)).toEqual([true, false, true]);
  });

  it('a preview card’s failed action says what the person ran', async () => {
    const chatId = await newChat();
    const toolUseId = await askAndShowMockup(chatId);

    await report(chatId, {
      toolUseId,
      error: 'Recipient not found',
      action: 'outlook_send_draft_confirm',
    });

    const [note] = await notesOf(chatId);
    expect(note.text).toContain('failed when the person ran outlook_send_draft_confirm:');
  });

  it('refuses a call that is not in this chat, and someone else’s chat, writing nothing', async () => {
    const chatId = await newChat();
    await askAndShowMockup(chatId);
    expect((await report(chatId, { toolUseId: 'toolu_elsewhere', error: 'x' })).status).toBe(404);

    const theirs = await newChat('bob');
    const theirCard = await askAndShowMockup(theirs);
    expect((await report(theirs, { toolUseId: theirCard, error: 'x' })).status).toBe(404);

    expect(await notesOf(chatId)).toEqual([]);
    expect(await notesOf(theirs)).toEqual([]);
  });

  it('refuses a report with no error to tell', async () => {
    const chatId = await newChat();
    const toolUseId = await askAndShowMockup(chatId);
    expect((await report(chatId, { toolUseId, error: '  ' })).status).toBe(400);
  });
});
