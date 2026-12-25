/**
 * All-day events for the calendar tools. A person names the days an event
 * covers, first and last; Graph wants two midnights in one time zone, the
 * second being the midnight after the last day.
 */

import { dateOf } from '../recurrence';

/** The days an all-day event covers, both included, YYYY-MM-DD. */
export interface AllDaySpan {
  firstDay: string;
  lastDay: string;
}

export type AllDayResult = { ok: true; val: AllDaySpan } | { ok: false; error: string };

type GraphTime = { dateTime: string; timeZone: string };

function shiftDay(day: string, by: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + by)).toISOString().slice(0, 10);
}

/**
 * The span a call asks for: `start` is the first day and `end` the last,
 * each a date or a date-time whose date alone counts. No end is one day.
 */
export function allDaySpan(start: string, end: string): AllDayResult {
  const first = dateOf(start);
  if (!first) {
    return { ok: false, error: 'start must be a date (YYYY-MM-DD) for an all-day event.' };
  }
  if (!end.trim()) return { ok: true, val: { firstDay: first.text, lastDay: first.text } };
  const last = dateOf(end);
  if (!last) return { ok: false, error: 'end must be a date (YYYY-MM-DD) for an all-day event.' };
  if (last.text < first.text) {
    return { ok: false, error: 'end must not be before start for an all-day event.' };
  }
  return { ok: true, val: { firstDay: first.text, lastDay: last.text } };
}

/**
 * The days an event already on the calendar touches, from its start and
 * end as wall-clock times in one zone. An end at midnight belongs to the
 * day before: a 9-to-midnight meeting, like an all-day event, ends there.
 */
export function daysOfEvent(start: string, end: string): AllDaySpan | null {
  const first = dateOf(start);
  const last = dateOf(end);
  if (!first || !last || last.text < first.text) return null;
  const endsAtMidnight = /^\d{4}-\d{2}-\d{2}(?:T00:00(?::00(?:\.0+)?)?)?$/.test(end.trim());
  const lastDay = endsAtMidnight && last.text > first.text ? shiftDay(last.text, -1) : last.text;
  return { firstDay: first.text, lastDay };
}

/** What Graph is sent beside `isAllDay: true`. */
export function allDayTimes(
  span: AllDaySpan,
  timezone: string
): { start: GraphTime; end: GraphTime } {
  return {
    start: { dateTime: `${span.firstDay}T00:00:00`, timeZone: timezone },
    end: { dateTime: `${shiftDay(span.lastDay, 1)}T00:00:00`, timeZone: timezone },
  };
}

/** The span in a person's words, for the reply. */
export function describeAllDay(span: AllDaySpan): string {
  return span.firstDay === span.lastDay
    ? `all day on ${span.firstDay}`
    : `all day from ${span.firstDay} through ${span.lastDay}`;
}
