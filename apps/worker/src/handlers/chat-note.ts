/**
 * security: the note is sealed in the same envelope
 * apps/web/lib/chat/content-crypto.ts's sealBlocks writes: under the chat's
 * own key (`renc2`), handed out on its owner's behalf by the delegate, the
 * one process that holds keys. A chat whose owner's key is locked cannot
 * take the note: the error says so and the caller records that no note
 * landed.
 *
 * why: this worker does not start chat turns. A turn runs in the web app
 * (apps/web/lib/chat/start-turn.ts), which opens the ones a pull request
 * subscription asks for from rows this worker marks (pr-pipeline-events.ts,
 * apps/web/lib/code/pr-wakes.ts). A note is what a chat gets when it is not
 * to be woken: a pipeline that has failed past the wake limit.
 */

import { getDataStore } from '@renkei/db';
import { encryptWithResourceKey } from '@renkei/crypto';
import { delegateClient } from '@renkei/delegate-client';

async function sealNote(chatId: string, text: string): Promise<string> {
  const chat = await getDataStore().chats.get(chatId);
  if (!chat) throw new Error('the chat is gone');
  const key = await delegateClient().ensureResourceKey(
    { kind: 'chat', resourceId: chatId },
    chat.ownerSubject
  );
  if (!key.ok) throw new Error(`the chat's key could not be opened (${key.err.type})`);
  return encryptWithResourceKey(JSON.stringify([{ type: 'text', text }]), key.val.id, key.val.key);
}

export async function insertChatNote(chatId: string, text: string): Promise<void> {
  const sealed = await sealNote(chatId, text);

  await getDataStore().chatThreads.insertMessage({
    chatId,
    turnId: null,
    role: 'user',
    kind: 'note',
    status: 'complete',
    content: sealed,
  });
}
