/**
 * A preview asking the chat a question.
 *
 * A preview in a chat is a sealed frame: it cannot send a message. What
 * it can do is offer one — the frame's own page puts `renkei.ask` on the
 * window (the app's lib/mockups/document.ts), and the chat puts what it
 * is given into the message box for the person to read, change and send
 * themselves. Anywhere else (the app's own pages, a test) there is nothing
 * to ask, and `canAskChat` says so.
 */

import { isRecord } from '@renkei/guards';

/** The longest question a preview may offer. */
export const ASK_MAX_CHARS = 500;

function asker(): ((question: string) => void) | null {
  if (typeof window === 'undefined') return null;
  const host: unknown = Reflect.get(window, 'renkei');
  if (!isRecord(host)) return null;
  const ask = host.ask;
  return typeof ask === 'function' ? (question) => void ask(question) : null;
}

/** Whether this page sits in a chat that takes questions. */
export function canAskChat(): boolean {
  return asker() !== null;
}

/**
 * Offer the chat a follow-up question. It lands in the person's message
 * box; nothing is sent. Answers whether there was a chat to offer it to.
 */
export function askChat(question: string): boolean {
  const ask = asker();
  const text = question.trim().slice(0, ASK_MAX_CHARS);
  if (!ask || !text) return false;
  ask(text);
  return true;
}
