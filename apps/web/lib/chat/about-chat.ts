/**
 * The About you interview as a chat (lib/context/interview.ts): one chat
 * of kind 'about' per person, made the first time they open the
 * questions and found again every time after. It is theirs and kept, but
 * it is not one of their chats: the sidebar and search leave it out.
 *
 * The turn engine reads the kind off the chat row (start-turn.ts): these
 * tools and no others, no connectors, the organization's default model
 * whatever the person prefers, the save running unasked, and the tokens on
 * the person's own ledger under `user_context`, outside their limits.
 */

import { getDataStore } from '@renkei/db';
import { askFormTools } from './ask-form-tool';
import type { LocalTool } from './local-tools';
import { myContextTools } from './platform-tools/my-context';
import { createChat, getChatRow, type ChatRow } from './store';

/** What the chat is called wherever a chat is named (a log line, the export). */
export const ABOUT_CHAT_TITLE = 'About you';

/** The interview's whole tool set: the form, and reading and replacing the person's document. */
export function aboutInterviewTools(): LocalTool[] {
  return [...askFormTools(), ...myContextTools()];
}

/** The person's about chat, made now when they have none. */
export async function openAboutChat(subject: string): Promise<ChatRow> {
  const found = await getDataStore().chats.findAbout(subject);
  const id =
    found?.id ??
    (await createChat({
      ownerSubject: subject,
      spaceId: null,
      // Never read: the turn takes the organization's default (start-turn.ts).
      llmModelId: null,
      toolConfig: { connectors: [] },
      thinkingEnabled: false,
      kind: 'about',
    }));
  const chat = await getChatRow(id);
  if (!chat) throw new Error('the about chat was made but could not be read back');
  return chat;
}
