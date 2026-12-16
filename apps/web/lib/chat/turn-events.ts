/**
 * why: the in-process channel between a running turn and the SSE routes
 * watching it is the fast path, for the common one-replica deployment.
 *
 * invariant: every event gets a sequence number and is kept in a bounded
 * ring. A browser that reconnects with `Last-Event-ID` inside the ring
 * replays exactly what it missed. One that reconnects after the ring moved
 * on (or on another replica, where no channel exists) is told so and falls
 * back to the database snapshot path in the stream route.
 *
 * why: the registry lives on globalThis for the same reason the database
 * client does, Next's separate module graphs. Entries linger briefly after
 * close so a late subscriber still sees the ending.
 */

import type { ChatStreamEvent } from './stream-events';
import type { ToolPermissionDecision } from './views';

export interface SequencedEvent {
  seq: number;
  event: ChatStreamEvent;
}

export interface TurnChannel {
  readonly turnId: string;
  readonly closed: boolean;
  readonly cancelRequested: boolean;

  readonly lastSeq: number;
  emit(event: ChatStreamEvent): void;
  /**
   * invariant: null means `fromSeq` fell out of the ring, and the caller
   * must take the snapshot path instead.
   */
  subscribe(fromSeq: number, listener: (event: SequencedEvent) => void): (() => void) | null;
  requestCancel(): void;
  onCancel(listener: () => void): void;
  /**
   * why: the fast path for a permission answer, the way requestCancel is
   * for Stop. The decision route calls this when the turn runs in this
   * process, so the runner's wait ends at once instead of on its next poll of
   * the row.
   *
   * invariant: the row is still written first. A decision reaches the runner
   * through the channel or the database, never only the channel, so a replica
   * switch mid-wait loses nothing.
   */
  resolveToolPermission(toolUseId: string, decision: ToolPermissionDecision): void;
  onToolPermission(
    listener: (answer: { toolUseId: string; decision: ToolPermissionDecision }) => void
  ): () => void;
  close(): void;
}

const RING_CAPACITY = 2_000;
const LINGER_MS = 30_000;

interface Registry {
  channels: Map<string, TurnChannel>;
}

declare global {
  var __renkeiChatChannels: Registry | undefined;
}

function registry(): Registry {
  return (globalThis.__renkeiChatChannels ??= { channels: new Map() });
}

export function openTurnChannel(turnId: string): TurnChannel {
  const ring: SequencedEvent[] = [];
  const listeners = new Set<(event: SequencedEvent) => void>();
  const cancelListeners = new Set<() => void>();
  const permissionListeners = new Set<
    (answer: { toolUseId: string; decision: ToolPermissionDecision }) => void
  >();
  let seq = 0;
  let closed = false;
  let cancelRequested = false;

  const channel: TurnChannel = {
    turnId,
    get closed() {
      return closed;
    },
    get cancelRequested() {
      return cancelRequested;
    },
    get lastSeq() {
      return seq;
    },
    emit(event) {
      if (closed) return;
      seq += 1;
      const entry = { seq, event };
      ring.push(entry);
      if (ring.length > RING_CAPACITY) ring.shift();
      for (const listener of listeners) {
        try {
          listener(entry);
        } catch {
          // why: a broken subscriber must not take the turn down with it.
        }
      }
    },
    subscribe(fromSeq, listener) {
      const oldest = ring.length > 0 ? ring[0].seq : seq + 1;
      // invariant: replay is possible when every event after fromSeq is still
      // held: either nothing was evicted (oldest is 1) or fromSeq is at least
      // the last evicted one.
      if (fromSeq + 1 < oldest) return null;
      for (const entry of ring) {
        if (entry.seq > fromSeq) listener(entry);
      }
      if (closed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    requestCancel() {
      if (cancelRequested) return;
      cancelRequested = true;
      for (const listener of cancelListeners) {
        try {
          listener();
        } catch {
          // why: a broken listener must not take the turn down with it.
        }
      }
    },
    onCancel(listener) {
      if (cancelRequested) {
        listener();
        return;
      }
      cancelListeners.add(listener);
    },
    resolveToolPermission(toolUseId, decision) {
      if (closed) return;
      for (const listener of permissionListeners) {
        try {
          listener({ toolUseId, decision });
        } catch {
          // why: a broken listener must not take the turn down with it.
        }
      }
    },
    onToolPermission(listener) {
      permissionListeners.add(listener);
      return () => {
        permissionListeners.delete(listener);
      };
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      cancelListeners.clear();
      permissionListeners.clear();
      const timer = setTimeout(() => {
        const current = registry().channels.get(turnId);
        if (current === channel) registry().channels.delete(turnId);
      }, LINGER_MS);
      // why: never keep a process alive for a bookkeeping timer.
      if (typeof timer === 'object' && 'unref' in timer) timer.unref();
    },
  };
  registry().channels.set(turnId, channel);
  return channel;
}

export function getTurnChannel(turnId: string): TurnChannel | undefined {
  return registry().channels.get(turnId);
}

/** why: only tests call this. */
export function resetTurnChannels(): void {
  registry().channels.clear();
}
