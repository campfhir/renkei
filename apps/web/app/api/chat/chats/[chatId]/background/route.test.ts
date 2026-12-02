/**
 * The background indicator's routes on the memory store: anyone who may
 * read the chat reads what is going on behind it; only its owner wakes
 * it from a sleep, and the woken turn is told who did.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/chat/access', () => ({ resolveChatAccess: jest.fn() }));
jest.mock('@/lib/chat/store', () => ({ getChatForOwner: jest.fn() }));
jest.mock('@/lib/chat/chat-keys', () => ({
  chatCipherById: jest.fn(async () =>
    jest.requireActual('@/lib/chat/content-crypto').resourceCipher({
      id: '00000000-0000-4000-8000-00000000c1fe',
      key: Buffer.alloc(32, 7),
    })
  ),
}));
jest.mock('@/lib/chat/start-turn', () => ({ startChatTurn: jest.fn() }));

import { NextRequest } from 'next/server';
import { err, ok } from '@campfhir/safe-functions/helpers';
import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { cancelTaskWait, getTaskWait, suspendOnTasks } from '@/lib/chat/tasks/wake';
import { GET } from './route';
import { POST as WAKE } from './wake/route';

const { getSessionFromRequest } = jest.requireMock<{ getSessionFromRequest: jest.Mock }>(
  '@/lib/session'
);
const { resolveChatAccess } = jest.requireMock<{ resolveChatAccess: jest.Mock }>(
  '@/lib/chat/access'
);
const { getChatForOwner } = jest.requireMock<{ getChatForOwner: jest.Mock }>('@/lib/chat/store');
const { startChatTurn } = jest.requireMock<{ startChatTurn: jest.Mock }>('@/lib/chat/start-turn');

const cipher = resourceCipher({
  id: '00000000-0000-4000-8000-00000000c1fe',
  key: Buffer.alloc(32, 7),
});
const CHAT = '00000000-0000-4000-8000-0000000000c2';
const params = { params: Promise.resolve({ chatId: CHAT }) };
const url = (path = '') => `http://test.local/api/chat/chats/${CHAT}/background${path}`;
const wake = () => WAKE(new NextRequest(url('/wake'), { method: 'POST' }), params);

async function sleep(reason: string | null = 'the staging pipeline') {
  await suspendOnTasks({
    chatId: CHAT,
    taskIds: [],
    events: ['completed'],
    mode: 'all',
    timeoutSeconds: 240,
    session: { subject: 'ann', roles: ['renkei-user'] },
    now: new Date(),
    reason: reason ? { text: reason, cipher } : null,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  registerDataStore(createMemoryDataStore());
  getSessionFromRequest.mockResolvedValue({
    subject: 'ann',
    name: 'Ann Lee',
    roles: ['renkei-user'],
  });
  resolveChatAccess.mockResolvedValue({ role: 'viewer', cipher, chat: { id: CHAT } });
  getChatForOwner.mockResolvedValue({ id: CHAT, ownerSubject: 'ann' });
  startChatTurn.mockResolvedValue(ok({ turnId: 'woken' }));
});

afterEach(async () => {
  await cancelTaskWait(CHAT);
  resetDataStore();
});

describe('GET background', () => {
  it('answers nothing going on for a chat with no sub-agent and no sleep', async () => {
    const response = await GET(new NextRequest(url()), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ agents: [], sleep: null });
  });

  it('answers the sleep and what it is waiting for, to a viewer too', async () => {
    await sleep();
    const body = await (await GET(new NextRequest(url()), params)).json();
    expect(body.sleep.reason).toBe('the staging pipeline');
    expect(new Date(body.sleep.deadlineAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('a chat the person cannot read is not found', async () => {
    resolveChatAccess.mockResolvedValue(null);
    expect((await GET(new NextRequest(url()), params)).status).toBe(404);
  });
});

describe('Wake now', () => {
  it('wakes the owner’s sleeping chat with a note turn, and the sleep is gone', async () => {
    await sleep();
    const response = await wake();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, woken: true });
    expect(startChatTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId: CHAT,
        kind: 'note',
        session: { subject: 'ann', roles: ['renkei-user'] },
        text: expect.stringContaining('Sleep ended early'),
      })
    );
    expect(await getTaskWait(CHAT)).toBeNull();
  });

  it('a chat that is not asleep answers that nothing was woken', async () => {
    expect(await (await wake()).json()).toEqual({ ok: true, woken: false });
    expect(startChatTurn).not.toHaveBeenCalled();
  });

  it('someone who does not own the chat wakes nothing', async () => {
    await sleep();
    getChatForOwner.mockResolvedValue(null);
    expect((await wake()).status).toBe(404);
    expect(await getTaskWait(CHAT)).not.toBeNull();
  });

  it('while a reply is under way the sleep stays, and the answer says so', async () => {
    await sleep();
    startChatTurn.mockResolvedValue(err('ALREADY_RUNNING'));
    const response = await wake();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('The assistant is replying');
    expect((await getTaskWait(CHAT, cipher))?.reason).toBe('the staging pipeline');
  });
});
