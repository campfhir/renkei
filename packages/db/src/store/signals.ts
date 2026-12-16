/**
 * why: a consumer in the same process as the producer waits on this
 * instead of its poll interval. The browser suite's server enqueues from
 * its routes and runs the agents worker and the event dispatcher beside
 * them (apps/web/lib/embedded-workers.ts), so "Run now" starts a run at
 * once.
 *
 * invariant: a worker in a process of its own never hears these and polls
 * as before.
 *
 * vendor: Next evaluates this package once per compilation graph, so the
 * state is anchored on globalThis, as the registry is: the routes' enqueue
 * must wake the waiters instrumentation started.
 */

export interface QueueSignal {
  /** invariant: how many times the queue has been woken; read it before claiming. */
  readonly version: number;

  wait(since: number, timeoutMs: number): Promise<void>;
}

interface SignalState {
  version: number;
  waiters: Set<() => void>;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-assertions
const globalForSignals = globalThis as unknown as {
  __renkeiQueueSignals?: Map<string, SignalState>;
};
const SIGNALS = (globalForSignals.__renkeiQueueSignals ??= new Map());

function stateOf(table: string): SignalState {
  let state = SIGNALS.get(table);
  if (!state) {
    state = { version: 0, waiters: new Set() };
    SIGNALS.set(table, state);
  }
  return state;
}

export function wakeQueue(table: string): void {
  const state = stateOf(table);
  state.version += 1;
  const waiters = [...state.waiters];
  state.waiters.clear();
  for (const wake of waiters) wake();
}

export function queueSignal(table: string): QueueSignal {
  const state = stateOf(table);
  return {
    get version() {
      return state.version;
    },
    wait(since, timeoutMs) {
      if (state.version !== since) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          state.waiters.delete(wake);
          resolve();
        }, timeoutMs);
        state.waiters.add(wake);
      });
    },
  };
}
