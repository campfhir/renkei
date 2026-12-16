/**
 * why: every log-writing process (the web app and each worker) polls the
 * organization's `logLevel` and pushes it onto its own adapters, so a
 * saved change takes effect on the next poll instead of at the next
 * deploy.
 */

import { getOrgSettings, type LogLevel } from './index';

const DEFAULT_POLL_INTERVAL_MS = 30_000;

/**
 * invariant: null means there is nothing to apply (the database is
 * unreachable). Callers leave the adapter's current level alone rather
 * than reset it to a guess.
 */
export async function getEffectiveLogLevel(): Promise<LogLevel | null> {
  const settings = await getOrgSettings();
  if (!settings.ok) return null;
  return settings.val.logLevel;
}

interface LevelHolder {
  level: string;
}

function hasLevel(value: unknown): value is LevelHolder {
  return (
    typeof value === 'object' &&
    value !== null &&
    'level' in value &&
    typeof value.level === 'string'
  );
}

/**
 * why: `logger.adapters` is read live on each tick, never as a snapshot.
 * The web app's PostgresAdapter attaches after this call, from
 * instrumentation.ts's async `register()` hook, and is picked up on the
 * next pass whatever the call order.
 *
 * invariant: the timer is unref'd, so it never keeps the process alive on
 * its own, and `apply` never rejects. A database hiccup skips that tick
 * rather than resetting the level, and a failure here (a misbehaving test
 * double included) cannot surface as an unhandled rejection and take down
 * the process this poller exists to keep logging for.
 *
 * invariant: the returned stop function is for tests; production
 * processes never call it.
 */
export function watchLogLevel(
  logger: { adapters: readonly unknown[] },
  intervalMs = DEFAULT_POLL_INTERVAL_MS
): () => void {
  const apply = async () => {
    try {
      const level = await getEffectiveLogLevel();
      if (level === null) return;
      for (const adapter of logger.adapters) {
        if (hasLevel(adapter)) adapter.level = level;
      }
    } catch {
      // why: best-effort sync; the next poll retries.
    }
  };

  void apply();
  const timer = setInterval(() => void apply(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
