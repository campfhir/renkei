/**
 * A project's plan drawn against the calendar: a bar for each milestone,
 * and under it one for each deliverable when they are asked for.
 *
 * A milestone runs from the day the one before it is due — or the day
 * the project started, for the first — to its own day. A deliverable
 * runs from the day it starts, or its milestone's first day when nobody
 * said, to the day it is due, or its milestone's day. What has no day to
 * end on is not drawn: it is listed as having no date yet.
 *
 * Pure: `today` is passed in, and where a bar sits is a fraction of the
 * chart's width, so the screen only multiplies.
 */

import { daysBetween, milestoneProgress, type MilestoneView } from './plan';

export type BarTone = 'done' | 'under_way' | 'late' | 'not_started';

export const BAR_TONE_LABEL: Record<BarTone, string> = {
  done: 'Done',
  under_way: 'Under way',
  late: 'Blocked or late',
  not_started: 'Not started',
};

export interface TimelineRow {
  id: string;
  name: string;
  kind: 'milestone' | 'deliverable';
  start: string;
  end: string;
  tone: BarTone;
  /** Where the bar starts and how wide it is, as fractions of the chart. */
  left: number;
  width: number;
}

export interface Timeline {
  /** The first and last day drawn. */
  from: string;
  to: string;
  days: number;
  rows: TimelineRow[];
  /** The start of each week or month drawn, with where it sits. */
  ticks: { day: string; left: number }[];
  /** Where today sits; null when it is off the chart. */
  today: number | null;
  /** The names of what has no day to draw it by. */
  undated: string[];
}

const MS_PER_DAY = 86_400_000;
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);

const earliest = (a: string, b: string): string => (a < b ? a : b);
const latest = (a: string, b: string): string => (a > b ? a : b);

/** Weeks are marked while they fit; a long plan is marked by the month. */
const WEEKS_MARKED_UP_TO_DAYS = 56;
/** As many marks as have room for their day beside each other. */
const MOST_TICKS = 8;

function ticksOf(from: string, to: string): string[] {
  const ticks: string[] = [];
  if (daysBetween(from, to) <= WEEKS_MARKED_UP_TO_DAYS) {
    for (let day = from; day <= to; day = addDays(day, 7)) ticks.push(day);
  } else {
    for (let day = `${from.slice(0, 7)}-01`; day <= to;) {
      if (day >= from) ticks.push(day);
      const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))];
      day = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    }
  }
  // A plan of years keeps every second month, or every third, and so on.
  const every = Math.ceil(ticks.length / MOST_TICKS);
  return ticks.filter((_, index) => index % every === 0);
}

/**
 * "Mar 1": a mark's day. A plan that runs past the end of a year is
 * marked by the month, and says which year each is in: "Mar 2027".
 */
export function tickLabel(day: string, plan: { from: string; to: string }): string {
  const years = plan.from.slice(0, 4) !== plan.to.slice(0, 4) && day.endsWith('-01');
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    ...(years ? { year: 'numeric' } : { day: 'numeric' }),
  }).format(new Date(`${day}T00:00:00Z`));
}

interface Span {
  id: string;
  name: string;
  kind: 'milestone' | 'deliverable';
  start: string;
  end: string;
  tone: BarTone;
}

/**
 * The plan as a timeline, or null when nothing on it has a day. The
 * chart starts on a Monday and runs a few days past its last bar.
 */
export function timeline(
  project: { startedOn: string; milestones: readonly MilestoneView[] },
  today: string,
  show: { deliverables: boolean }
): Timeline | null {
  const spans: Span[] = [];
  const undated: string[] = [];
  let cursor = project.startedOn;
  for (const milestone of project.milestones) {
    const end = milestone.dueDate;
    const start = end ? earliest(cursor, end) : cursor;
    const progress = milestoneProgress(milestone);
    if (end) {
      spans.push({
        id: milestone.id,
        name: milestone.name,
        kind: 'milestone',
        start,
        end,
        tone:
          progress === 'done'
            ? 'done'
            : progress === 'blocked' || end < today
              ? 'late'
              : progress === 'in_progress'
                ? 'under_way'
                : 'not_started',
      });
      cursor = latest(cursor, end);
    } else undated.push(milestone.name);
    if (!show.deliverables) continue;
    for (const deliverable of milestone.deliverables) {
      const due = deliverable.dueDate ?? end;
      if (!due) {
        undated.push(deliverable.name);
        continue;
      }
      const done = deliverable.status === 'done';
      spans.push({
        id: deliverable.id,
        name: deliverable.name,
        kind: 'deliverable',
        start: earliest(deliverable.startDate ?? start, due),
        end: due,
        tone: done
          ? 'done'
          : deliverable.status === 'blocked' || due < today
            ? 'late'
            : deliverable.status === 'not_started'
              ? 'not_started'
              : 'under_way',
      });
    }
  }
  if (spans.length === 0) return null;
  const first = spans.reduce((day, span) => earliest(day, span.start), spans[0].start);
  const last = spans.reduce((day, span) => latest(day, span.end), spans[0].end);
  // Back to the Monday on or before the first day; a few days of air after the last.
  const weekday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const from = addDays(first, -weekday);
  const to = addDays(last, 3);
  const days = daysBetween(from, to) + 1;
  const at = (day: string): number => daysBetween(from, day) / days;
  return {
    from,
    to,
    days,
    rows: spans.map((span) => ({
      ...span,
      left: at(span.start),
      // A bar covers its last day too; one that starts and ends the same day is a day wide.
      width: (daysBetween(span.start, span.end) + 1) / days,
    })),
    ticks: ticksOf(from, to).map((day) => ({ day, left: at(day) })),
    today: today >= from && today <= to ? at(today) + 0.5 / days : null,
    undated,
  };
}
