import { getDataStore } from '@renkei/db';
import { CODE_CHAT_META } from './icons';

/** The `meta` a chat's notification is written with: whether the chat is in a code space. */
export async function chatNoticeMeta(chatId: string): Promise<typeof CODE_CHAT_META | null> {
  const store = getDataStore();
  const chat = await store.chats.get(chatId);
  const space = chat?.spaceId ? await store.spaces.get(chat.spaceId) : null;
  return space?.kind === 'code' ? CODE_CHAT_META : null;
}
