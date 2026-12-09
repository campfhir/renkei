/**
 * A chat, watched from outside a turn: what a client that did not start
 * the turn needs to hear — a terminal (the Renkei CLI) whose chat was
 * sent a message from the page, or the other way round. Three things
 * move: which turn is running, the owner's queue behind it, and the
 * thread itself — a reply can start and end between two looks, and is
 * then known only by the thread having grown.
 *
 * `watchEvents` says what to send given what was last sent, so the route
 * (`…/chats/[chatId]/watch`) is only the loop around it.
 */

import type { QueuedSend } from './views';

/** What the watcher was last told. `turnId` undefined: nothing yet. */
export interface Watched {
  turnId: string | null | undefined;
  /** The queue as last sent, serialized; undefined before the first. */
  queue: string | undefined;
  /** When the thread last grew, as last seen; undefined before the first look. */
  threadAt: string | null | undefined;
}

export type WatchEvent =
  /** The chat's running turn, or null when none is: sent first, and whenever it changes. */
  | { type: 'turn'; turnId: string | null }
  /** The owner's queued sends, whole: sent first, and whenever they change. */
  | { type: 'queue'; queue: QueuedSend[] }
  /**
   * The thread has grown since the last look: read the chat again. Not
   * sent at the start — the watcher has just read it.
   */
  | { type: 'thread' };

export const NOTHING_WATCHED: Watched = {
  turnId: undefined,
  queue: undefined,
  threadAt: undefined,
};

/** The events owed for the chat as it is now, and what has then been told. */
export function watchEvents(
  last: Watched,
  now: { turnId: string | null; queue: QueuedSend[]; threadAt: string | null }
): { events: WatchEvent[]; told: Watched } {
  const events: WatchEvent[] = [];
  if (last.threadAt !== undefined && last.threadAt !== now.threadAt) {
    events.push({ type: 'thread' });
  }
  if (last.turnId !== now.turnId) events.push({ type: 'turn', turnId: now.turnId });
  const queue = JSON.stringify(now.queue);
  if (last.queue !== queue) events.push({ type: 'queue', queue: now.queue });
  return { events, told: { turnId: now.turnId, queue, threadAt: now.threadAt } };
}
