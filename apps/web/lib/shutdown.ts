/**
 * vendor: `next start` closes its listener on SIGTERM/SIGINT and then waits
 * for every pending after() callback before it exits.
 *
 * why: a chat turn is an after() callback that can legitimately run for hours
 * (lib/code/turn.ts), so without help the process sits there until the
 * container's stop timeout kills it outright, mid-tool-call, rows left
 * `running`. So `installShutdownHandlers` listens for the same signals
 * (beside Next's own listener, which stays in place) and everything
 * long-lived registers with `onShutdown`: a turn runner suspends itself
 * (lib/chat/turn-runner.ts, resumed elsewhere by turn-recovery.ts), an event
 * stream closes so the listener can drain. Each settles fast enough that the
 * process exits cleanly inside the grace period.
 *
 * On globalThis, like the turn channels and the logger: Next keeps separate
 * module graphs, and there is exactly one process shutting down.
 */

import { logger } from '@/lib/logger';

type ShutdownListener = () => void | Promise<void>;

function logListenerFailure(error: unknown): void {
  logger.error('a shutdown listener threw; the process keeps shutting down without it: {error}', {
    component: 'web/shutdown',
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
}

interface ShutdownState {
  shuttingDown: boolean;
  listeners: Set<ShutdownListener>;
  installed: boolean;
}

declare global {
  var __renkeiShutdown: ShutdownState | undefined;
}

function state(): ShutdownState {
  return (globalThis.__renkeiShutdown ??= {
    shuttingDown: false,
    listeners: new Set(),
    installed: false,
  });
}

export function isShuttingDown(): boolean {
  return state().shuttingDown;
}

/**
 * invariant: registering after shutdown began runs the listener at once. A
 * listener may return a promise, and beginShutdown waits for them all,
 * bounded. It must never throw: a failure is swallowed so one slow or broken
 * subscriber cannot keep the rest from settling.
 */
export function onShutdown(listener: ShutdownListener): () => void {
  const current = state();
  if (current.shuttingDown) {
    void Promise.resolve().then(listener).catch(logListenerFailure);
    return () => {};
  }
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
  };
}

/**
 * invariant: idempotent: a second signal (Docker sends SIGTERM, then the
 * shell's SIGINT, say) changes nothing. Never throws; returns once the
 * listeners have settled or `waitMs` ran out.
 */
export async function beginShutdown(waitMs = 5_000): Promise<void> {
  const current = state();
  if (current.shuttingDown) return;
  current.shuttingDown = true;
  const listeners = [...current.listeners];
  current.listeners.clear();
  const settled = Promise.allSettled(
    listeners.map((listener) => Promise.resolve().then(listener).catch(logListenerFailure))
  );
  await Promise.race([settled, new Promise<void>((resolve) => setTimeout(resolve, waitMs))]);
}

/**
 * vendor: Next's own handler on the same signals closes the listener and
 * waits for after() work. This one runs beside it, once per process, and is
 * what makes that wait short.
 */
export function installShutdownHandlers(
  log: (signal: string) => void = () => {},
  waitMs = 5_000
): void {
  const current = state();
  if (current.installed) return;
  current.installed = true;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      log(signal);
      void beginShutdown(waitMs);
    });
  }
}

export function resetShutdownForTests(): void {
  globalThis.__renkeiShutdown = { shuttingDown: false, listeners: new Set(), installed: false };
}
