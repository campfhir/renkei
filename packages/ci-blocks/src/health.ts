/**
 * why: nothing of a server in it, so the Environments page, the tools that
 * answer a chat or an agent, and the worker's sweep that notices an application
 * gone quiet all read alike. The check-in itself is
 * apps/web/lib/ci/health-rules.ts.
 *
 * invariant: Renkei never calls the application. Once the next check-in is
 * overdue the environment is potentially failing (`late`), when three in a row
 * have been missed it is `failed`, and one that said it was `stopping` and then
 * went quiet is `stopped`.
 */

export const HEALTH_STATUSES = ['starting', 'healthy', 'degraded', 'error', 'stopping'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export const DEFAULT_INTERVAL_SECONDS = 60 * 60;
export const MISSES_TO_FAIL = 3;

export interface HealthSource {
  status: string | null;
  /** invariant: ISO. */
  sentAt: string | null;
  intervalSeconds: number | null;
}

export type HealthState =
  /** invariant: a token was issued; nothing has checked in with it yet. */
  | 'waiting'
  | HealthStatus
  /** invariant: the next check-in is overdue. */
  | 'late'
  /** invariant: three in a row were missed. */
  | 'failed'
  /** invariant: it said it was stopping, and has not checked in since. */
  | 'stopped';

export interface HealthReading {
  state: HealthState;
  missed: number;
  /** invariant: ISO; null before the first. */
  dueAt: string | null;
  intervalSeconds: number;
}

/**
 * invariant: a check-in is not late the instant it is due: it has a tenth of
 * its interval (at least half a minute, at most five) to arrive.
 */
export function readHealth(view: HealthSource, now: number): HealthReading {
  const intervalSeconds = view.intervalSeconds ?? DEFAULT_INTERVAL_SECONDS;
  const status = HEALTH_STATUSES.find((s) => s === view.status);
  if (!status || !view.sentAt) {
    return { state: 'waiting', missed: 0, dueAt: null, intervalSeconds };
  }
  const interval = intervalSeconds * 1000;
  const due = Date.parse(view.sentAt) + interval;
  const grace = Math.min(5 * 60_000, Math.max(30_000, interval / 10));
  const overdue = now - due - grace;
  const dueAt = new Date(due).toISOString();
  if (overdue <= 0) return { state: status, missed: 0, dueAt, intervalSeconds };
  const missed = 1 + Math.floor(overdue / interval);
  if (status === 'stopping') return { state: 'stopped', missed, dueAt, intervalSeconds };
  return {
    state: missed >= MISSES_TO_FAIL ? 'failed' : 'late',
    missed,
    dueAt,
    intervalSeconds,
  };
}

/**
 * invariant: every state an environment can be announced in. `waiting` is not
 * one: nothing has happened yet.
 */
export const HEALTH_STATES: readonly HealthState[] = [
  ...HEALTH_STATUSES,
  'late',
  'failed',
  'stopped',
];

const TROUBLED: readonly HealthState[] = ['degraded', 'error', 'late', 'failed', 'stopped'];
export function isTroubled(state: string | null): boolean {
  return TROUBLED.some((s) => s === state);
}

export interface HealthChange {
  /** invariant: null when no state was announced. */
  from: string | null;
  to: HealthState;
  missed: number;
}

/**
 * invariant: there is a change to announce only when the environment's state
 * now is not the one last announced. Nothing before the first check-in.
 */
export function healthChange(
  source: HealthSource & { announcedState: string | null },
  now: number
): HealthChange | null {
  const reading = readHealth(source, now);
  if (reading.state === 'waiting' || reading.state === source.announcedState) return null;
  return { from: source.announcedState, to: reading.state, missed: reading.missed };
}
