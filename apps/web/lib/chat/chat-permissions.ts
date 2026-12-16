/**
 * invariant: what the owner decided about a tool for ONE chat. Allow: an
 * act tool runs without asking, for the rest of this chat. Block: never
 * offered here again, refused if called from memory. Ask: a tool that only
 * reads, made to ask before it runs here. It is stored on the chat
 * (`chats.tool_permissions`, migration 197), so it goes with the chat and
 * never reaches the person's other chats. A turn reads it at its start
 * (start-turn.ts, via tool-decision.ts); the routes write it the moment
 * the person answers.
 *
 * security: the organization's locked high-risk tools ask whatever is
 * allowed here. The card does not offer to allow one and tool-decision.ts
 * asks anyway.
 */

import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import { TOOL_NAME } from './permission-rules';

export interface ChatToolAnswers {
  /** invariant: tools that run unasked in this chat; sorted, unique. */
  allow: string[];
  /** invariant: tools this chat never offers; sorted, unique. */
  deny: string[];
  /** invariant: tools that ask before they run here (reading ones made to ask); sorted, unique. */
  ask: string[];
}

export const NO_CHAT_TOOL_ANSWERS: ChatToolAnswers = { allow: [], deny: [], ask: [] };

function names(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw.filter((entry): entry is string => typeof entry === 'string' && TOOL_NAME.test(entry))
    ),
  ].sort();
}

/**
 * invariant: `stored` is whatever jsonb hands back. A name on more than
 * one list keeps the stricter answer: blocked over asking over allowed.
 */
export function parseChatToolAnswers(stored: unknown): ChatToolAnswers {
  if (!isRecord(stored)) return NO_CHAT_TOOL_ANSWERS;
  const deny = names(stored.deny);
  const ask = names(stored.ask).filter((name) => !deny.includes(name));
  const allow = names(stored.allow).filter((name) => !deny.includes(name) && !ask.includes(name));
  return { allow, deny, ask };
}

/** invariant: 'clear' takes a decision back. */
export type ChatToolRule = 'allow' | 'deny' | 'ask' | 'clear';

export function isChatToolRule(value: unknown): value is ChatToolRule {
  return value === 'allow' || value === 'deny' || value === 'ask' || value === 'clear';
}

/** invariant: the tool moves onto `rule`'s list and off the others; 'clear' takes it off all. */
export function withChatToolAnswer(
  answers: ChatToolAnswers,
  name: string,
  rule: ChatToolRule
): ChatToolAnswers {
  const off = (list: string[]) => list.filter((entry) => entry !== name);
  const next = { allow: off(answers.allow), deny: off(answers.deny), ask: off(answers.ask) };
  if (rule !== 'clear') next[rule].push(name);
  return { allow: next.allow.sort(), deny: next.deny.sort(), ask: next.ask.sort() };
}

/**
 * invariant: null when the name is not a tool name or the chat is gone.
 *
 * why: read fresh, change, write back. Two answers in the same instant can
 * race; the card asks one call at a time, so they do not.
 */
export async function rememberChatToolAnswer(
  chatId: string,
  name: string,
  rule: ChatToolRule
): Promise<ChatToolAnswers | null> {
  if (!TOOL_NAME.test(name)) return null;
  const chat = await getDataStore().chats.get(chatId);
  if (!chat) return null;
  const next = withChatToolAnswer(parseChatToolAnswers(chat.toolPermissions), name, rule);
  const empty = next.allow.length === 0 && next.deny.length === 0 && next.ask.length === 0;
  await getDataStore().chats.setToolPermissions(chatId, empty ? null : next);
  return next;
}

/** invariant: none when the chat is gone. */
export async function readChatToolAnswers(chatId: string): Promise<ChatToolAnswers> {
  const chat = await getDataStore().chats.get(chatId);
  return chat ? parseChatToolAnswers(chat.toolPermissions) : NO_CHAT_TOOL_ANSWERS;
}
