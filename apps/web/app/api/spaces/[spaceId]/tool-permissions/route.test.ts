/**
 * A space's tool settings for its chats (GET/PUT
 * /api/spaces/:spaceId/tool-permissions), on a test database:
 * an editor sets Allow and Ask and clears them; a locked tool cannot be
 * allowed; someone without the space finds nothing.
 */

jest.mock('@/lib/session', () => ({ getSessionFromRequest: jest.fn() }));
jest.mock('@/lib/chat/permission-catalog', () => ({ listChatToolGroups: async () => [] }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { invalidateSettingsCache, setOrgSettings } from '@renkei/settings';
import { GET, PUT } from './route';

const { getSessionFromRequest: mockGetSession } = jest.requireMock<{
  getSessionFromRequest: jest.Mock;
}>('@/lib/session');

let me: string;

useTestDataStore();

beforeEach(() => {
  invalidateSettingsCache();
  me = `alice-${randomUUID()}`;
  mockGetSession.mockImplementation(async () => ({ subject: me, roles: ['renkei-user'] }));
});

afterEach(() => {
  invalidateSettingsCache();
});

const spaceOf = (owner: string) =>
  getDataStore().spaces.create({
    ownerSubject: owner,
    name: 'Sprint',
    description: null,
    toolConfig: null,
  });
const params = (spaceId: string) => ({ params: Promise.resolve({ spaceId }) });
const put = (spaceId: string, body: unknown) =>
  PUT(
    new NextRequest('http://test.local/x', { method: 'PUT', body: JSON.stringify(body) }),
    params(spaceId)
  );

describe('a space’s tool settings for its chats', () => {
  it('its owner sets Allow and Ask, and clears them', async () => {
    const spaceId = await spaceOf(me);
    expect(
      (await (await put(spaceId, { tool: 'card_create', rule: 'allow' })).json()).settings
    ).toEqual({
      allow: ['card_create'],
      ask: [],
    });
    expect(
      (await (await put(spaceId, { tool: 'chat_memory_list', rule: 'ask' })).json()).settings
    ).toEqual({
      allow: ['card_create'],
      ask: ['chat_memory_list'],
    });
    await put(spaceId, { tool: 'card_create', rule: 'clear' });
    const read = await (await GET(new NextRequest('http://test.local/x'), params(spaceId))).json();
    expect(read).toMatchObject({
      settings: { allow: [], ask: ['chat_memory_list'] },
      canEdit: true,
    });
  });

  it('cannot allow a tool the organization locks', async () => {
    const spaceId = await spaceOf(me);
    await setOrgSettings({ lockedHighRiskTools: ['outlook_send_mail'] });
    expect((await put(spaceId, { tool: 'outlook_send_mail', rule: 'allow' })).status).toBe(409);
  });

  it('refuses a rule it does not know, and someone the space is not shared with finds nothing', async () => {
    const spaceId = await spaceOf(me);
    expect((await put(spaceId, { tool: 'card_create', rule: 'deny' })).status).toBe(400);
    const theirs = await spaceOf(`bob-${randomUUID()}`);
    expect((await put(theirs, { tool: 'card_create', rule: 'allow' })).status).toBe(404);
  });
});
