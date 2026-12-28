/**
 * Switching a connector on from a chat, against a real database: it goes
 * on in the chat and in the person's default for new chats, and a chat
 * with no toolset of its own keeps following that default. What the
 * person has connected is given here; reading it is tool-surface.ts's.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { connectorOffers, switchOnFromChat } from './connector-offer-state';
import { getChatRow } from './store';
import { CHAT_CORE_CONNECTORS } from './tool-config';
import { getDefaultChatTools } from './tool-prefs';

jest.mock('./tool-surface', () => ({
  listChatConnectors: async () => [{ key: 'jira', count: 3, core: false }],
}));

useTestDataStore({ per: 'file' });

describe('switching a connector on from a chat', () => {
  const newChat = async (subject: string, connectors: string[] | null) => {
    const id = await getDataStore().chats.create({
      ownerSubject: subject,
      spaceId: null,
      llmModelId: null,
      toolConfig: connectors ? { connectors } : null,
      thinkingEnabled: false,
      autoMode: false,
    });
    const chat = await getChatRow(id);
    if (!chat) throw new Error('no such chat');
    return chat;
  };
  const stateOf = async (subject: string, chatId: string, key: string) => {
    const chat = await getChatRow(chatId);
    if (!chat) throw new Error('no such chat');
    return (await connectorOffers(subject, chat)).find((offer) => offer.key === key)?.state;
  };

  it('says a connected connector is off in a chat that starts with the core tools', async () => {
    const subject = `offer-${randomUUID().slice(0, 8)}`;
    const chat = await newChat(subject, null);
    expect(await stateOf(subject, chat.id, 'jira')).toBe('off');
  });

  it('puts it in the person’s default, which a chat with no toolset of its own follows', async () => {
    const subject = `offer-${randomUUID().slice(0, 8)}`;
    const chat = await newChat(subject, null);
    expect(await switchOnFromChat(subject, chat, ['jira'])).toEqual({ ok: true, connectors: null });
    expect((await getChatRow(chat.id))?.toolConfig).toBeNull();
    expect((await getDefaultChatTools(subject, { fresh: true }))?.connectors).toEqual(
      [...CHAT_CORE_CONNECTORS, 'jira'].sort()
    );
    expect(await stateOf(subject, chat.id, 'jira')).toBe('on');
    // The next chat starts with it.
    expect(await stateOf(subject, (await newChat(subject, null)).id, 'jira')).toBe('on');
  });

  it('puts it on a chat that has its own toolset as well, keeping what the chat had', async () => {
    const subject = `offer-${randomUUID().slice(0, 8)}`;
    const chat = await newChat(subject, ['knowledge']);
    expect(await switchOnFromChat(subject, chat, ['jira'])).toEqual({
      ok: true,
      connectors: ['jira', 'knowledge'],
    });
    expect((await getChatRow(chat.id))?.toolConfig).toEqual({ connectors: ['jira', 'knowledge'] });
    expect((await getDefaultChatTools(subject, { fresh: true }))?.connectors).toContain('jira');
  });

  it('refuses one the person does not have, and changes nothing', async () => {
    const subject = `offer-${randomUUID().slice(0, 8)}`;
    const chat = await newChat(subject, null);
    expect(await switchOnFromChat(subject, chat, ['zoom'])).toEqual({
      ok: false,
      reason: 'unknown',
    });
    expect(await getDefaultChatTools(subject, { fresh: true })).toBeNull();
  });
});
