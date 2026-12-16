/**
 * why: kept apart from the server actions so it can be tested without a
 * database.
 */

/**
 * security: the zone reaches `AT TIME ZONE` as a bound parameter, so it
 * cannot inject. The check is for correctness.
 *
 * vendor: Postgres raises on an unknown zone, which would turn a bad browser
 * value into a failed page rather than a slightly wrong one.
 */
export function safeTimeZone(timeZone: string | undefined): string {
  if (!timeZone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}
