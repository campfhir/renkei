/**
 * The background indicator's routes on a test database: anyone who may
 * read the chat reads what is going on behind it; only its owner wakes
 * it from a sleep, and the woken turn is told who did; the pull requests
 * it watches are listed, and only its owner stops a watch of their own.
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
jest.mock('@/lib/audit-events', () => ({ recordAuditEvent: jest.fn() }));

import { NextRequest } from 'next/server';
import { err, ok } from '@campfhir/safe-functions/helpers';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { resourceCipher } from '@/lib/chat/content-crypto';
import { cancelTaskWait, getTaskWait, suspendOnTasks } from '@/lib/chat/tasks/wake';
import { GET } from './route';
import { POST as WAKE } from './wake/route';
import { POST as STOP_WATCH } from './watches/[watchId]/stop/route';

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
// Ann's chat in her code project, made for each test (the database holds
// a wait or a watch only for a chat and a project it has).
let CHAT: string;
let PROJECT: string;
const params = () => ({ params: Promise.resolve({ chatId: CHAT }) });
const url = (path = '') => `http://test.local/api/chat/chats/${CHAT}/background${path}`;
const wake = () => WAKE(new NextRequest(url('/wake'), { method: 'POST' }), params());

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

// Declared before the database, so it clears the wait and its timer while the database is still there.
afterEach(async () => {
  await cancelTaskWait(CHAT);
});

useTestDataStore();

beforeEach(async () => {
  jest.clearAllMocks();
  PROJECT = await getDataStore().chatProjects.create({
    ownerSubject: 'ann',
    name: 'Site',
    description: null,
    toolConfig: null,
    repo: { provider: 'github', fullName: 'acme/site', branch: null },
  });
  CHAT = await getDataStore().chats.create({
    ownerSubject: 'ann',
    projectId: PROJECT,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
  getSessionFromRequest.mockResolvedValue({
    subject: 'ann',
    name: 'Ann Lee',
    roles: ['renkei-user'],
  });
  resolveChatAccess.mockResolvedValue({ role: 'viewer', cipher, chat: { id: CHAT } });
  getChatForOwner.mockResolvedValue({ id: CHAT, ownerSubject: 'ann' });
  startChatTurn.mockResolvedValue(ok({ turnId: 'woken' }));
});

describe('GET background', () => {
  it('answers nothing going on for a chat with no helper bot and no sleep', async () => {
    const response = await GET(new NextRequest(url()), params());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ agents: [], sleep: null, watches: [] });
  });

  it('answers the sleep and what it is waiting for, to a viewer too', async () => {
    await sleep();
    const body = await (await GET(new NextRequest(url()), params())).json();
    expect(body.sleep.reason).toBe('the staging pipeline');
    expect(new Date(body.sleep.deadlineAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('a chat the person cannot read is not found', async () => {
    resolveChatAccess.mockResolvedValue(null);
    expect((await GET(new NextRequest(url()), params())).status).toBe(404);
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

describe('watched pull requests', () => {
  const key = (subscriberSubject = 'ann') => ({
    provider: 'github',
    repoFullName: 'acme/site',
    prNumber: 42,
    subscriberSubject,
  });
  async function watch(subscriberSubject = 'ann'): Promise<string> {
    const store = getDataStore().codeProjects;
    await store.savePrSubscription({
      ...key(subscriberSubject),
      projectId: PROJECT,
      chatId: CHAT,
      watchPipelines: true,
      watchReviews: false,
      wakeChat: true,
      autoMerge: false,
      instructionSealed: null,
      expiresAt: new Date(Date.now() + 60_000),
      sourceBranch: 'fix/login',
    });
    return (await store.getActivePrSubscription(key(subscriberSubject)))!.id;
  }
  const stop = (watchId: string) =>
    STOP_WATCH(new NextRequest(url(`/watches/${watchId}/stop`), { method: 'POST' }), {
      params: Promise.resolve({ chatId: CHAT, watchId }),
    });

  it('are listed with what is watched and the branch', async () => {
    const id = await watch();
    const body = await (await GET(new NextRequest(url()), params())).json();
    expect(body.watches).toEqual([
      expect.objectContaining({
        id,
        prNumber: 42,
        repoFullName: 'acme/site',
        branch: 'fix/login',
        pipelines: true,
        reviews: false,
        mergeWhenGreen: false,
      }),
    ]);
  });

  it('the owner stops one, and it is gone from the list', async () => {
    const id = await watch();
    const response = await stop(id);
    expect(await response.json()).toEqual({ ok: true, stopped: true });
    expect(await getDataStore().codeProjects.getActivePrSubscription(key())).toBeNull();
    expect((await (await GET(new NextRequest(url()), params())).json()).watches).toEqual([]);
    // Already over: the same answer as nothing to stop.
    expect(await (await stop(id)).json()).toEqual({ ok: true, stopped: false });
  });

  it('someone who does not own the chat stops nothing', async () => {
    const id = await watch();
    getChatForOwner.mockResolvedValue(null);
    expect((await stop(id)).status).toBe(404);
    expect(await getDataStore().codeProjects.getActivePrSubscription(key())).not.toBeNull();
  });

  it('a watch that is somebody else’s is left alone', async () => {
    const id = await watch('bob');
    expect(await (await stop(id)).json()).toEqual({ ok: true, stopped: false });
    expect(await getDataStore().codeProjects.getActivePrSubscription(key('bob'))).not.toBeNull();
  });
});
