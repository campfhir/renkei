/**
 * invariant: a watcher is a client that did not start the turn: a terminal
 * (the Renkei CLI) whose chat was sent a message from the page, or the
 * other way round.
 *
 * why: the thread's own time is watched beside the running turn and the
 * owner's queue because a reply can start and end between two looks, and
 * is then known only by the thread having grown.
 */

import type { MachineView } from '@/lib/code/local/machine';
import type { QueuedSend } from './views';

/** invariant: `turnId` undefined means the watcher has been told nothing yet. */
export interface Watched {
  turnId: string | null | undefined;
  /** invariant: serialized; undefined before the first send. */
  queue: string | undefined;
  /** invariant: undefined before the first look. */
  threadAt: string | null | undefined;
  /** invariant: serialized; undefined before the first send, or for a chat that is not local. */
  machine?: string;
}

export type WatchEvent =
  /** invariant: null when no turn is running. Sent first, and whenever it changes. */
  | { type: 'turn'; turnId: string | null }
  /** invariant: the whole queue, sent first and whenever it changes. */
  | { type: 'queue'; queue: QueuedSend[] }
  /**
   * invariant: not sent at the start, because the watcher has just read the
   * chat.
   */
  | { type: 'thread' }
  /**
   * invariant: a local chat only; null while the watcher's own machine is not
   * connected. Sent first, and whenever it comes, goes, or changes.
   */
  | { type: 'machine'; machine: MachineView | null };

export const NOTHING_WATCHED: Watched = {
  turnId: undefined,
  queue: undefined,
  threadAt: undefined,
};

export function watchEvents(
  last: Watched,
  now: {
    turnId: string | null;
    queue: QueuedSend[];
    threadAt: string | null;
    /** invariant: undefined for a chat that is not a local code space's. */
    machine?: MachineView | null;
  }
): { events: WatchEvent[]; told: Watched } {
  const events: WatchEvent[] = [];
  if (last.threadAt !== undefined && last.threadAt !== now.threadAt) {
    events.push({ type: 'thread' });
  }
  if (last.turnId !== now.turnId) events.push({ type: 'turn', turnId: now.turnId });
  const queue = JSON.stringify(now.queue);
  if (last.queue !== queue) events.push({ type: 'queue', queue: now.queue });
  const machine = now.machine === undefined ? undefined : JSON.stringify(now.machine);
  if (machine !== undefined && last.machine !== machine) {
    events.push({ type: 'machine', machine: now.machine ?? null });
  }
  return {
    events,
    told: {
      turnId: now.turnId,
      queue,
      threadAt: now.threadAt,
      ...(machine !== undefined ? { machine } : {}),
    },
  };
}
