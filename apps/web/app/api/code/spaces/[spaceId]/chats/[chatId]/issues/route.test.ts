/**
 * Issue cards for a chat (GET /api/code/spaces/:id/chats/:chatId/issues),
 * on a test database: what issue-cards.spec.ts used to read off the real
 * route through a page — a space whose branch names no issue and a chat
 * with no pull request yet answer nothing to look up, with no error, so
 * the cards stay hidden (issue-cards.model.ts). A chat the person cannot
 * reach is not found.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));

import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { GET } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

const ME = 'member@example.com';

useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
  mockGetSession.mockResolvedValue({ subject: ME, roles: ['renkei-user'] });
});

function codeSpace(): Promise<string> {
  return getDataStore().spaces.create({
    ownerSubject: ME,
    name: 'Issue cards',
    description: null,
    toolConfig: null,
    repo: { provider: 'github', fullName: 'acme/site', branch: 'main' },
  });
}

function chatIn(spaceId: string): Promise<string> {
  return getDataStore().chats.create({
    ownerSubject: ME,
    spaceId,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
    autoMode: false,
  });
}

function read(spaceId: string, chatId: string) {
  return GET(
    new NextRequest(`http://test.local/api/code/spaces/${spaceId}/chats/${chatId}/issues`),
    { params: Promise.resolve({ spaceId, chatId }) }
  );
}

describe('GET /api/code/spaces/:id/chats/:chatId/issues', () => {
  it('answers nothing to show when the branch names no issue and the chat has no pull request', async () => {
    const spaceId = await codeSpace();
    const chatId = await chatIn(spaceId);

    const response = await read(spaceId, chatId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jira: null, github: null });
  });

  it('someone else’s chat is not found', async () => {
    const spaceId = await codeSpace();
    const theirs = await getDataStore().chats.create({
      ownerSubject: 'someone@example.com',
      spaceId: null,
      llmModelId: null,
      toolConfig: null,
      thinkingEnabled: false,
      autoMode: false,
    });
    expect((await read(spaceId, theirs)).status).toBe(404);
  });
});
