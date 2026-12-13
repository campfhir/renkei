/**
 * The usage pages' time zone check, kept apart from the server actions so it
 * can be tested without a database.
 */

/**
 * An IANA zone name we are willing to hand to Postgres, or UTC.
 *
 * This reaches `AT TIME ZONE` as a bound parameter, so it cannot inject; the
 * check is for correctness, since Postgres raises on an unknown zone and would
 * turn a bad browser value into a failed page rather than a slightly wrong one.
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
