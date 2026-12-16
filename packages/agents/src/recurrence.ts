/**
 * why: rules are stored as objects, not a cron string. Users never see
 * cron, the validator checks fields instead of parsing a language, and a
 * `cron` variant can join the union later behind the same function.
 *
 * invariant: a schedule's rules combine by union, earliest candidate wins,
 * in one timezone shared by every rule. An occurrence on a blacked-out date
 * is skipped or shifted day by day, at the same wall-clock time, to the
 * previous or next clear day. A backward shift that lands in the past
 * becomes a skip, so `next_run_at` is always strictly in the future.
 *
 * why: timezones use Intl only, no date library, per the repo's
 * zero-dependency bias. The wall-clock to instant conversion iterates on
 * the zone's offset: one step everywhere except within an hour of a DST
 * transition, two steps there. A local time that does not exist
 * (spring-forward gap) resolves to the instant an hour later, a repeated
 * one (fall-back) to the earlier pass: the least surprising answers for
 * "run at 02:30".
 *
 * why: monthly `day` clamps to the month's length ("the 31st" fires Feb
 * 28), the calendar-app convention. Skipping short months would leave
 * months with no run.
 *
 * invariant: active hours constrain only sub-daily rules (today, only
 * `{every:'hour'}`). A rule with an `at` already fires once at a chosen
 * time, so they do not apply to it. An overnight window is two entries
 * (00:00-08:00 and 19:00-24:00), not one that wraps midnight. A window
 * without `weekdays` means every day, so rows from before the field keep
 * their behavior. Empty or absent `activeHours` means unrestricted.
 */

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type Recurrence =
  | { every: 'hour' }
  | { every: 'day'; at: string }
  | { every: 'weekday'; at: string } // invariant: Monday to Friday
  | { every: 'week'; weekday: Weekday; at: string }
  | { every: 'month'; day: number; at: string }
  | { every: 'month'; on: 'last-day' | 'first-weekday' | 'last-weekday'; at: string }
  | { every: 'month'; nth: 1 | 2 | 3 | 4 | -1; weekday: Weekday; at: string };

export const MAX_SCHEDULE_RULES = 5;
export const MAX_SCHEDULE_BLACKOUTS = 20;
export const MAX_ACTIVE_HOURS = 8;

export type BlackoutEntry =
  | { date: string; label?: string } // invariant: 'YYYY-MM-DD', one day
  | { start: string; end: string; label?: string } // invariant: both ends included
  | { annual: string; label?: string }; // invariant: 'MM-DD', every year

export type BlackoutPolicy = 'skip' | 'before' | 'after';

/**
 * invariant: times are 'HH:MM' on the wall clock; `end` may be "24:00" for
 * the end of day. `weekdays` is 0-6 with Sunday=0; omitted means every day.
 */
export interface ActiveHoursWindow {
  start: string;
  end: string;
  weekdays?: Weekday[];
}

export interface ScheduleConfig {
  /** invariant: 1 to MAX_SCHEDULE_RULES rules; the earliest wins. */
  recurrences: Recurrence[];
  /** invariant: the IANA zone every rule's wall-clock times are read in. */
  timezone: string;
  /** invariant: 'YYYY-MM-DD' in `timezone`; no occurrence before this date. */
  startAt?: string;
  /** invariant: the id of an org schedule_calendars row. */
  calendarId?: string;
  /** invariant: added to the calendar's dates, not in place of them. */
  blackouts?: BlackoutEntry[];
  /** invariant: absent means 'after'. */
  blackoutPolicy?: BlackoutPolicy;
  /** invariant: only sub-daily rules are held to these; at most MAX_ACTIVE_HOURS. */
  activeHours?: ActiveHoursWindow[];
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const END_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ANNUAL_PATTERN = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** invariant: a blackout shift travels this far at most; past it the rule yields nothing. */
const SHIFT_CAP_DAYS = 30;
/** why: the worst gap between occurrences among the rule kinds is about 35 days. */
const WALK_DAYS = 62;

export function shownValue(value: unknown): string {
  if (value === undefined) return 'nothing';
  const json = JSON.stringify(value);
  if (json === undefined) return String(value);
  return json.length > 40 ? `${json.slice(0, 39)}…` : json;
}

/**
 * invariant: null means `value` is a Recurrence. `isRecurrence` is this
 * function's boolean face, so a verdict and its reason cannot drift apart.
 *
 * why: the messages name the offending key and its accepted values, because
 * the union above is the whole vocabulary: a caller writing a rule by hand
 * (over MCP, say) has no other way to learn that Sunday is `{every:
 * 'week', weekday: 0}` and not `{every: 'sunday'}`.
 */
export function recurrenceIssue(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `a rule must be an object (got ${shownValue(value)})`;
  }
  const rec: {
    every?: unknown;
    at?: unknown;
    weekday?: unknown;
    day?: unknown;
    on?: unknown;
    nth?: unknown;
  } = value;
  const atIssue =
    typeof rec.at === 'string' && TIME_PATTERN.test(rec.at)
      ? null
      : `"at" must be a 24-hour "HH:MM" wall-clock time (got ${shownValue(rec.at)})`;
  const weekdayIssue =
    typeof rec.weekday === 'number' &&
    Number.isInteger(rec.weekday) &&
    rec.weekday >= 0 &&
    rec.weekday <= 6
      ? null
      : `"weekday" must be an integer 0-6, Sunday=0 (got ${shownValue(rec.weekday)})`;
  switch (rec.every) {
    case 'hour':
      return null;
    case 'day':
    case 'weekday':
      return atIssue;
    case 'week':
      return atIssue ?? weekdayIssue;
    case 'month': {
      // why: jsonb is untyped, and a row carrying two monthly discriminants
      // would make the day filter ambiguous.
      const forms = [rec.day !== undefined, rec.on !== undefined, rec.nth !== undefined];
      if (forms.filter(Boolean).length !== 1) {
        return (
          'a monthly rule needs exactly one of "day" (1-31), "on" ("last-day", ' +
          '"first-weekday" or "last-weekday"), or "nth" (1-4, or -1 for last) with "weekday"'
        );
      }
      if (atIssue) return atIssue;
      if (rec.day !== undefined) {
        return typeof rec.day === 'number' &&
          Number.isInteger(rec.day) &&
          rec.day >= 1 &&
          rec.day <= 31
          ? null
          : `"day" must be an integer 1-31 (got ${shownValue(rec.day)})`;
      }
      if (rec.on !== undefined) {
        return rec.on === 'last-day' || rec.on === 'first-weekday' || rec.on === 'last-weekday'
          ? null
          : `"on" must be "last-day", "first-weekday" or "last-weekday" (got ${shownValue(rec.on)})`;
      }
      if (rec.nth !== 1 && rec.nth !== 2 && rec.nth !== 3 && rec.nth !== 4 && rec.nth !== -1) {
        return `"nth" must be 1, 2, 3, 4, or -1 for last (got ${shownValue(rec.nth)})`;
      }
      return weekdayIssue;
    }
    default:
      return `"every" must be "hour", "day", "weekday", "week" or "month" (got ${shownValue(rec.every)})`;
  }
}

export function isRecurrence(value: unknown): value is Recurrence {
  return recurrenceIssue(value) === null;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** invariant: a real calendar date, so 2026-02-30 is refused. */
export function isValidDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
  );
}

export function isBlackoutEntry(value: unknown): value is BlackoutEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry: {
    date?: unknown;
    start?: unknown;
    end?: unknown;
    annual?: unknown;
    label?: unknown;
  } = value;
  if (entry.label !== undefined && typeof entry.label !== 'string') return false;
  if (typeof entry.date === 'string') return isValidDateString(entry.date);
  if (typeof entry.start === 'string' && typeof entry.end === 'string') {
    return (
      isValidDateString(entry.start) && isValidDateString(entry.end) && entry.start <= entry.end
    );
  }
  if (typeof entry.annual === 'string') return ANNUAL_PATTERN.test(entry.annual);
  return false;
}

export function isActiveHoursWindow(value: unknown): value is ActiveHoursWindow {
  if (typeof value !== 'object' || value === null) return false;
  const window: { start?: unknown; end?: unknown; weekdays?: unknown } = value;
  if (typeof window.start !== 'string' || !TIME_PATTERN.test(window.start)) return false;
  if (typeof window.end !== 'string' || !END_TIME_PATTERN.test(window.end)) return false;
  if (window.start >= window.end) return false;
  if (window.weekdays !== undefined) {
    if (
      !Array.isArray(window.weekdays) ||
      window.weekdays.length === 0 ||
      window.weekdays.length > 7 ||
      !window.weekdays.every(
        (day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * invariant: no windows means unrestricted. `end` is exclusive: a window
 * ending "20:00" covers up to 19:59 and "24:00" covers through 23:59.
 * `weekday` is 0-6 with Sunday=0.
 */
function inActiveHours(
  hour: number,
  minute: number,
  weekday: number,
  windows?: ActiveHoursWindow[]
): boolean {
  if (!windows || windows.length === 0) return true;
  const hhmm = `${pad2(hour)}:${pad2(minute)}`;
  return windows.some(
    (window) =>
      window.start <= hhmm &&
      hhmm < window.end &&
      (window.weekdays === undefined || window.weekdays.some((day) => day === weekday))
  );
}

/**
 * invariant: dates are compared as 'YYYY-MM-DD' strings in the schedule's
 * timezone.
 *
 * why: ISO dates compare lexicographically, so ranges need no parsing.
 */
export function blackoutPredicate(
  entries: readonly BlackoutEntry[]
): (localDate: string) => boolean {
  if (entries.length === 0) return () => false;
  return (localDate: string) =>
    entries.some((entry) => {
      if ('date' in entry && typeof entry.date === 'string') return entry.date === localDate;
      if ('start' in entry && typeof entry.start === 'string') {
        return entry.start <= localDate && localDate <= entry.end;
      }
      if ('annual' in entry && typeof entry.annual === 'string') {
        return localDate.slice(5) === entry.annual;
      }
      return false;
    });
}

/**
 * invariant: the one reader of a stored config, shared by the store, the
 * sweep and tests. Null means the jsonb is unusable.
 *
 * why: rows written before multi-rule carried a single `recurrence`. It is
 * read as a one-rule list, so a replica sweeping mid-deploy, before
 * migration 042 runs, still fires correctly.
 */
export function parseScheduleConfig(value: unknown): ScheduleConfig | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const config: {
    recurrences?: unknown;
    recurrence?: unknown;
    timezone?: unknown;
    startAt?: unknown;
    calendarId?: unknown;
    blackouts?: unknown;
    blackoutPolicy?: unknown;
    activeHours?: unknown;
  } = value;

  if (typeof config.timezone !== 'string' || !config.timezone) return null;

  let recurrences: Recurrence[];
  if (Array.isArray(config.recurrences)) {
    if (config.recurrences.length === 0 || !config.recurrences.every(isRecurrence)) return null;
    recurrences = config.recurrences;
  } else if (isRecurrence(config.recurrence)) {
    recurrences = [config.recurrence];
  } else {
    return null;
  }

  if (config.startAt !== undefined) {
    if (typeof config.startAt !== 'string' || !isValidDateString(config.startAt)) return null;
  }
  if (config.calendarId !== undefined && typeof config.calendarId !== 'string') return null;
  let blackouts: BlackoutEntry[] | undefined;
  if (config.blackouts !== undefined) {
    if (!Array.isArray(config.blackouts) || !config.blackouts.every(isBlackoutEntry)) return null;
    blackouts = config.blackouts;
  }
  if (
    config.blackoutPolicy !== undefined &&
    config.blackoutPolicy !== 'skip' &&
    config.blackoutPolicy !== 'before' &&
    config.blackoutPolicy !== 'after'
  ) {
    return null;
  }
  let activeHours: ActiveHoursWindow[] | undefined;
  if (config.activeHours !== undefined) {
    if (
      !Array.isArray(config.activeHours) ||
      config.activeHours.length > MAX_ACTIVE_HOURS ||
      !config.activeHours.every(isActiveHoursWindow)
    ) {
      return null;
    }
    activeHours = config.activeHours;
  }

  return {
    recurrences,
    timezone: config.timezone,
    ...(typeof config.startAt === 'string' ? { startAt: config.startAt } : {}),
    ...(typeof config.calendarId === 'string' && config.calendarId
      ? { calendarId: config.calendarId }
      : {}),
    ...(blackouts && blackouts.length > 0 ? { blackouts } : {}),
    ...(config.blackoutPolicy !== undefined ? { blackoutPolicy: config.blackoutPolicy } : {}),
    ...(activeHours && activeHours.length > 0 ? { activeHours } : {}),
  };
}

/**
 * why: fixed key order and no undefined members, so "did the schedule
 * actually change?" is a string comparison.
 */
export function serializeScheduleConfig(config: ScheduleConfig): string {
  return JSON.stringify({
    recurrences: config.recurrences,
    timezone: config.timezone,
    ...(config.startAt ? { startAt: config.startAt } : {}),
    ...(config.calendarId ? { calendarId: config.calendarId } : {}),
    ...(config.blackouts && config.blackouts.length > 0 ? { blackouts: config.blackouts } : {}),
    ...(config.blackoutPolicy ? { blackoutPolicy: config.blackoutPolicy } : {}),
    ...(config.activeHours && config.activeHours.length > 0
      ? { activeHours: config.activeHours }
      : {}),
  });
}

export interface WallClock {
  year: number;
  month: number; // invariant: 1-12
  day: number;
  hour: number;
  minute: number;
  weekday: number; // invariant: 0 (Sunday) to 6
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function wallClockAt(instant: Date, timezone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    // vendor: Intl renders midnight as '24' under hour12:false in some engines.
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: Math.max(0, WEEKDAYS.indexOf(get('weekday'))),
  };
}

/** invariant: minutes east of UTC. */
function offsetMinutes(instant: Date, timezone: string): number {
  const wall = wallClockAt(instant, timezone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

export function instantOfWallClock(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string
): Date {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // why: the first guess assumes the offset at the target equals the offset
  // at the naive instant; the refinement corrects it across a transition.
  const guess = asUtc - offsetMinutes(new Date(asUtc), timezone) * 60_000;
  const refined = asUtc - offsetMinutes(new Date(guess), timezone) * 60_000;
  // why: a wall time inside a spring-forward gap never round-trips; the two
  // guesses oscillate an hour apart forever. Reading the refined instant
  // back detects it. On a mismatch the earlier guess is taken, which renders
  // as the time shifted forward past the gap (02:30 → 03:30), the convention
  // date libraries settled on.
  const wall = wallClockAt(new Date(refined), timezone);
  if (wall.hour === hour && wall.minute === minute) return new Date(refined);
  return new Date(guess);
}

function parseTime(at: string): { hour: number; minute: number } {
  const match = TIME_PATTERN.exec(at);
  if (!match) throw new Error(`invalid time: ${at}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function dateStringOf(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function matchesRuleDay(recurrence: Recurrence, dayCursor: Date): boolean {
  if (recurrence.every === 'day') return true;
  const weekday = dayCursor.getUTCDay();
  if (recurrence.every === 'weekday') return weekday >= 1 && weekday <= 5;
  if (recurrence.every === 'week') return weekday === recurrence.weekday;
  // why: 'hour' never reaches the day walk; the narrowing is for TypeScript.
  if (recurrence.every !== 'month') return false;
  // why: day-of-month arithmetic in UTC on the cursor tracks the zone's
  // calendar, because the walk starts from the zone's wall clock.
  const day = dayCursor.getUTCDate();
  const lastDay = new Date(
    Date.UTC(dayCursor.getUTCFullYear(), dayCursor.getUTCMonth() + 1, 0)
  ).getUTCDate();
  if ('day' in recurrence) {
    // example: "the 31st" fires on the last day of a shorter month.
    return day === Math.min(recurrence.day, lastDay);
  }
  if ('on' in recurrence) {
    const workday = weekday >= 1 && weekday <= 5;
    switch (recurrence.on) {
      case 'last-day':
        return day === lastDay;
      case 'first-weekday':
        // invariant: the first workday is the 1st when it is Mon-Fri, else the
        // following Monday (the 2nd or 3rd).
        return workday && (day === 1 || (weekday === 1 && day <= 3));
      case 'last-weekday':
        return workday && (day === lastDay || (weekday === 5 && day >= lastDay - 2));
    }
  }
  if (weekday !== recurrence.weekday) return false;
  // invariant: 'last' means within the final seven days of the month.
  return recurrence.nth === -1 ? day > lastDay - 7 : Math.ceil(day / 7) === recurrence.nth;
}

interface RuleOptions {
  isBlackout?: (localDate: string) => boolean;
  policy?: BlackoutPolicy;
  /** invariant: only an 'hour' rule is held to these. */
  activeHours?: ActiveHoursWindow[];
}

/**
 * invariant: strictly after `from`; null when the walk and the blackout
 * handling find none.
 */
function nextRunOfRule(
  recurrence: Recurrence,
  timezone: string,
  from: Date,
  options: RuleOptions = {}
): Date | null {
  const isBlackout = options.isBlackout ?? (() => false);
  const policy = options.policy ?? 'after';

  if (recurrence.every === 'hour') {
    // why: the top of the next hour is the same instant in every timezone, but
    // a blackout suppresses the whole local day and active hours suppress the
    // hours outside their windows. Policy is irrelevant: shifting an hourly
    // run is indistinguishable from skipping to the next clear, in-window hour.
    const next = new Date(from.getTime());
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
    for (let hops = 0; hops <= (SHIFT_CAP_DAYS + 2) * 24; hops += 1) {
      const wall = wallClockAt(next, timezone);
      const clear = !isBlackout(dateStringOf(wall.year, wall.month, wall.day));
      if (clear && inActiveHours(wall.hour, wall.minute, wall.weekday, options.activeHours)) {
        return next;
      }
      next.setUTCHours(next.getUTCHours() + 1);
    }
    return null;
  }

  const { hour, minute } = parseTime(recurrence.at);

  const start = wallClockAt(from, timezone);
  for (let offset = 0; offset < WALK_DAYS; offset += 1) {
    // vendor: Date.UTC normalizes day overflow, so the walk is calendar-correct.
    const dayCursor = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    if (!matchesRuleDay(recurrence, dayCursor)) continue;

    const year = dayCursor.getUTCFullYear();
    const month = dayCursor.getUTCMonth() + 1;
    const day = dayCursor.getUTCDate();
    const natural = instantOfWallClock(year, month, day, hour, minute, timezone);
    // why: an occurrence that already passed is nobody's to shift.
    if (natural.getTime() <= from.getTime()) continue;

    if (!isBlackout(dateStringOf(year, month, day))) return natural;

    if (policy === 'skip') continue;
    const step = policy === 'after' ? 1 : -1;
    for (let shift = 1; shift <= SHIFT_CAP_DAYS; shift += 1) {
      const shifted = new Date(Date.UTC(year, month - 1, day + shift * step));
      const sYear = shifted.getUTCFullYear();
      const sMonth = shifted.getUTCMonth() + 1;
      const sDay = shifted.getUTCDate();
      if (isBlackout(dateStringOf(sYear, sMonth, sDay))) continue;
      const candidate = instantOfWallClock(sYear, sMonth, sDay, hour, minute, timezone);
      if (candidate.getTime() > from.getTime()) return candidate;
      // why: a backward shift that lands in the past means the occurrence in
      // effect already happened, so it is skipped.
      break;
    }
    if (policy === 'after') {
      // why: no clear day within the cap means the rule is smothered; it yields
      // nothing rather than fire mid-blackout.
      return null;
    }
    // why: 'before' found no clear day ahead (past, or capped), so this
    // occurrence is skipped.
  }
  return null;
}

/**
 * why: the original entry point, kept for callers that hold one rule and
 * for the builder's per-rule preview.
 *
 * invariant: strictly after `from`. Throws when the walk finds nothing,
 * which cannot happen without blackouts.
 */
export function computeNextRun(recurrence: Recurrence, timezone: string, from: Date): Date {
  const next = nextRunOfRule(recurrence, timezone, from);
  if (!next) throw new Error('no next run found within 62 days');
  return next;
}

/**
 * invariant: strictly after `from`, and not before `startAt`. Throws only
 * when every rule comes up dry; the sweep reports that by disabling the
 * trigger with last_error.
 *
 * why: `calendarBlackout` is the org calendar already resolved, a database
 * row this pure function must not fetch.
 */
export function computeNextRunForSchedule(
  config: ScheduleConfig,
  from: Date,
  calendarBlackout?: (localDate: string) => boolean
): Date {
  let effectiveFrom = from;
  if (config.startAt) {
    const [year, month, day] = config.startAt.split('-').map(Number);
    // why: one ms before the start date's midnight, so an occurrence at
    // midnight on the start date still counts as strictly after.
    const startInstant = new Date(
      instantOfWallClock(year, month, day, 0, 0, config.timezone).getTime() - 1
    );
    if (startInstant.getTime() > from.getTime()) effectiveFrom = startInstant;
  }

  const own = blackoutPredicate(config.blackouts ?? []);
  const isBlackout = calendarBlackout
    ? (localDate: string) => calendarBlackout(localDate) || own(localDate)
    : own;
  const options: RuleOptions = {
    isBlackout,
    policy: config.blackoutPolicy ?? 'after',
    activeHours: config.activeHours,
  };

  let earliest: Date | null = null;
  for (const rule of config.recurrences) {
    const candidate = nextRunOfRule(rule, config.timezone, effectiveFrom, options);
    if (candidate && (!earliest || candidate.getTime() < earliest.getTime())) {
      earliest = candidate;
    }
  }
  if (!earliest) throw new Error('no next run found within 62 days');
  return earliest;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function ordinal(value: number): string {
  const tail = value % 10;
  const teens = value % 100;
  if (teens >= 11 && teens <= 13) return `${value}th`;
  return `${value}${tail === 1 ? 'st' : tail === 2 ? 'nd' : tail === 3 ? 'rd' : 'th'}`;
}

/** why: lowercase, so rules can be joined into a sentence. */
export function describeRecurrence(recurrence: Recurrence): string {
  switch (recurrence.every) {
    case 'hour':
      return 'every hour';
    case 'day':
      return `every day at ${recurrence.at}`;
    case 'weekday':
      return `every weekday (Mon–Fri) at ${recurrence.at}`;
    case 'week':
      return `every ${WEEKDAY_NAMES[recurrence.weekday]} at ${recurrence.at}`;
    case 'month': {
      if ('day' in recurrence) {
        return `the ${ordinal(recurrence.day)} of each month at ${recurrence.at}`;
      }
      if ('on' in recurrence) {
        const what =
          recurrence.on === 'last-day'
            ? 'last day'
            : recurrence.on === 'first-weekday'
              ? 'first weekday'
              : 'last weekday';
        return `the ${what} of each month at ${recurrence.at}`;
      }
      const which = recurrence.nth === -1 ? 'last' : ordinal(recurrence.nth);
      return `the ${which} ${WEEKDAY_NAMES[recurrence.weekday]} of each month at ${recurrence.at}`;
    }
  }
}

/**
 * why: the one humanizer shared by the builder's trigger list, the
 * LLM-facing agent description and the worker, so no two surfaces describe
 * the same schedule differently.
 */
export function describeSchedule(config: ScheduleConfig): string {
  const rules = config.recurrences.map(describeRecurrence).join(', and ');
  const sentence = rules.charAt(0).toUpperCase() + rules.slice(1);
  const extras: string[] = [];
  if (config.startAt) extras.push(`starting ${config.startAt}`);
  if (config.calendarId || (config.blackouts && config.blackouts.length > 0)) {
    const policy = config.blackoutPolicy ?? 'after';
    extras.push(
      policy === 'skip'
        ? 'skipping blackout dates'
        : policy === 'before'
          ? 'shifting blackout dates to the previous clear day'
          : 'shifting blackout dates to the next clear day'
    );
  }
  if (config.activeHours && config.activeHours.length > 0) {
    const windows = config.activeHours
      .map((window) => {
        const clock = `${window.start}–${window.end}`;
        if (!window.weekdays || window.weekdays.length === 7) return clock;
        const days = [...window.weekdays]
          .sort((a, b) => a - b)
          .map((day) => WEEKDAY_NAMES[day].slice(0, 3))
          .join('/');
        return `${clock} ${days}`;
      })
      .join(', ');
    extras.push(`active ${windows}`);
  }
  return extras.length > 0 ? `${sentence} — ${extras.join(', ')}` : sentence;
}
