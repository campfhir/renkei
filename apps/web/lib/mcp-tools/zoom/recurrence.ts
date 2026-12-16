/**
 * vendor: Zoom is the narrower calendar. A recurring, fixed-time meeting is
 * type 8; it repeats daily, weekly or monthly (never yearly), on ONE weekday
 * for a monthly "nth weekday", and caps the interval per frequency.
 *
 * why: each of those limits is refused here by name instead of being left to
 * Zoom's own message. The repeat vocabulary is the shared one
 * (../recurrence.ts).
 */

import {
  WEEKDAYS,
  WEEK_OF_MONTH,
  dateOf,
  describeRecurrence,
  parseRecurrenceInput,
  recurrenceFieldSchema,
  weekdayOfDate,
  type RecurrenceInput,
  type Weekday,
} from '../recurrence';

export const ZOOM_RECURRING_MEETING_TYPE = 8;

/** vendor: Zoom's documented maximum repeat_interval per frequency. */
const MAX_INTERVAL = { daily: 90, weekly: 12, monthly: 3 } as const;
const UNITS = { daily: 'days', weekly: 'weeks', monthly: 'months' } as const;

export interface ZoomRecurrence {
  /** vendor: 1 daily, 2 weekly, 3 monthly. */
  type: 1 | 2 | 3;
  repeat_interval: number;
  /** vendor: weekly, as "1,3,5". Zoom counts Sunday as 1. */
  weekly_days?: string;
  monthly_day?: number;
  /** vendor: -1 last, 1-4. */
  monthly_week?: -1 | 1 | 2 | 3 | 4;
  monthly_week_day?: number;
  end_times?: number;
  /** vendor: UTC, yyyy-MM-ddTHH:mm:ssZ. */
  end_date_time?: string;
}

export interface ZoomRecurrenceValue {
  recurrence: ZoomRecurrence;
  /**
   * invariant: the series in a person's words, for the reply and the preview
   * card.
   */
  description: string;
  /** invariant: the checked input, as the preview card hands it on to confirm. */
  input: Omit<RecurrenceInput, 'startDate'>;
}

export type ZoomRecurrenceResult =
  { ok: true; val: ZoomRecurrenceValue | null } | { ok: false; error: string };

export const zoomRecurrenceFieldSchema = recurrenceFieldSchema({
  frequencies: ['daily', 'weekly', 'monthly'],
  note: 'Zoom repeats at most every 90 days, 12 weeks or 3 months.',
});

const WEEK_INDEX = { first: 1, second: 2, third: 3, fourth: 4, last: -1 } as const;

function fail(error: string): ZoomRecurrenceResult {
  return { ok: false, error };
}

/**
 * invariant: null when no `recurrence` argument was given. `start` is the
 * meeting's start as the tool received it; the series begins on its date.
 */
export function parseZoomRecurrence(value: unknown, start: string): ZoomRecurrenceResult {
  const parsed = parseRecurrenceInput(value, start);
  if (!parsed.ok) return parsed;
  if (!parsed.val) return { ok: true, val: null };
  const input = parsed.val;
  if (input.frequency === 'yearly') {
    return fail('recurrence.frequency: Zoom meetings repeat daily, weekly or monthly, not yearly.');
  }
  const maxInterval = MAX_INTERVAL[input.frequency];
  if (input.interval > maxInterval) {
    return fail(
      `recurrence.interval: Zoom repeats a ${input.frequency} meeting at most every ${maxInterval} ${UNITS[input.frequency]}.`
    );
  }

  let recurrence: ZoomRecurrence;
  switch (input.frequency) {
    case 'daily':
      recurrence = { type: 1, repeat_interval: input.interval };
      break;
    case 'weekly':
      recurrence = {
        type: 2,
        repeat_interval: input.interval,
        weekly_days: (input.daysOfWeek ?? []).map((day) => WEEKDAYS.indexOf(day) + 1).join(','),
      };
      break;
    case 'monthly':
      if (input.weekOfMonth) {
        const days = input.daysOfWeek ?? [];
        if (days.length !== 1) {
          return fail(
            'recurrence.daysOfWeek: a monthly Zoom meeting on a weekday takes exactly one weekday.'
          );
        }
        recurrence = {
          type: 3,
          repeat_interval: input.interval,
          monthly_week: WEEK_INDEX[input.weekOfMonth],
          monthly_week_day: WEEKDAYS.indexOf(days[0]) + 1,
        };
      } else {
        recurrence = {
          type: 3,
          repeat_interval: input.interval,
          monthly_day: input.dayOfMonth ?? 1,
        };
      }
      break;
  }
  if (input.until) recurrence.end_date_time = `${input.until}T23:59:59Z`;
  else if (input.occurrences) recurrence.end_times = input.occurrences;

  const { startDate: _startDate, ...rest } = input;
  return { ok: true, val: { recurrence, description: describeRecurrence(input), input: rest } };
}

function rec(value: unknown): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function weekdayAt(index: unknown): Weekday | null {
  const parsed = typeof index === 'number' ? index : Number(index);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 7 ? WEEKDAYS[parsed - 1] : null;
}

/**
 * invariant: null for a meeting that does not repeat or a shape this cannot
 * read. `start` is the meeting's start_time.
 */
export function describeZoomRecurrence(value: unknown, start: string): string | null {
  const recurrence = rec(value);
  const interval =
    typeof recurrence.repeat_interval === 'number' && recurrence.repeat_interval > 0
      ? recurrence.repeat_interval
      : 1;
  const startDate = dateOf(start) ?? { text: '', year: 1, month: 1, day: 1 };
  const end =
    typeof recurrence.end_date_time === 'string'
      ? { until: recurrence.end_date_time.slice(0, 10) }
      : typeof recurrence.end_times === 'number' && recurrence.end_times > 0
        ? { occurrences: recurrence.end_times }
        : {};
  switch (recurrence.type) {
    case 1:
      return describeRecurrence({ frequency: 'daily', interval, ...end, startDate });
    case 2: {
      const daysOfWeek = String(recurrence.weekly_days ?? '')
        .split(',')
        .map(weekdayAt)
        .filter((day): day is Weekday => day !== null);
      return describeRecurrence({
        frequency: 'weekly',
        interval,
        daysOfWeek: daysOfWeek.length > 0 ? daysOfWeek : [weekdayOfDate(startDate)],
        ...end,
        startDate,
      });
    }
    case 3: {
      const weekDay = weekdayAt(recurrence.monthly_week_day);
      const week = typeof recurrence.monthly_week === 'number' ? recurrence.monthly_week : null;
      if (weekDay && week !== null) {
        const weekOfMonth = week === -1 ? 'last' : (WEEK_OF_MONTH[week - 1] ?? 'first');
        return describeRecurrence({
          frequency: 'monthly',
          interval,
          weekOfMonth,
          daysOfWeek: [weekDay],
          ...end,
          startDate,
        });
      }
      return describeRecurrence({
        frequency: 'monthly',
        interval,
        dayOfMonth:
          typeof recurrence.monthly_day === 'number' ? recurrence.monthly_day : startDate.day,
        ...end,
        startDate,
      });
    }
    default:
      return null;
  }
}
