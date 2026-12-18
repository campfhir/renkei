/**
 * The chats the Renkei CLI offers to resume (GET
 * /api/code/local/spaces/:spaceId/chats), on a test database: the
 * person's own chats in the local space, newest first, with their resume
 * codes; archived chats and other people's are left out, and a space that
 * is not local, or not theirs to open, is not found.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import { GET } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

const ME = 'member@example.com';
const SOMEONE = 'someone@example.com';

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
});

function space(local = true, ownerSubject = ME): Promise<string> {
  return getDataStore().spaces.create({
    ownerSubject,
    name: 'app',
    description: null,
    toolConfig: null,
    local,
  });
}

function chatIn(spaceId: string, ownerSubject = ME): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject,
    spaceId,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

function list(spaceId: string, query = '') {
  return GET(new NextRequest(`http://test.local/api/code/local/spaces/${spaceId}/chats${query}`), {
    params: Promise.resolve({ spaceId }),
  });
}

describe('GET /api/code/local/spaces/:spaceId/chats', () => {
  it('lists the person’s own open chats, newest first, with their resume codes', async () => {
    const spaceId = await space();
    const first = await chatIn(spaceId);
    const second = await chatIn(spaceId);
    const archived = await chatIn(spaceId);
    await chatIn(spaceId, SOMEONE);
    const chats = getDataStore().chats;
    await chats.update(ME, archived, { archived: true });
    // Renamed last: touched last, so listed first.
    await chats.update(ME, first, { title: 'Fix the login page' });

    const response = await list(spaceId);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.chats.map((chat: { chatId: string }) => chat.chatId)).toEqual([first, second]);
    expect(body.chats[0]).toEqual({
      chatId: first,
      code: resumeCodeOf(first),
      title: 'Fix the login page',
      updatedAt: expect.any(String),
    });
    expect(body.chats[1].title).toBeNull();
  });

  it('answers no more than the limit asked', async () => {
    const spaceId = await space();
    await chatIn(spaceId);
    await chatIn(spaceId);
    const body = await (await list(spaceId, '?limit=1')).json();
    expect(body.chats).toHaveLength(1);
  });

  it('a space that is not local, or not the person’s to open, is not found', async () => {
    expect((await list(await space(false))).status).toBe(404);
    expect((await list(await space(true, SOMEONE))).status).toBe(404);
    expect((await list('not-a-space')).status).toBe(404);
  });
});
