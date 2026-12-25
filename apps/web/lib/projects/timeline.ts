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

import {
  daysBetween,
  doneCount,
  milestoneColour,
  milestoneProgress,
  type DeliverableView,
  type MilestoneView,
} from './plan';
import { RISK_LEVEL_LABEL, riskLevel, type RiskLevel, type RiskView } from './risks';

/** How far along a bar's work is. */
export type BarStatus = 'done' | 'under_way' | 'blocked' | 'not_started';

export const BAR_STATUS_LABEL: Record<BarStatus, string> = {
  done: 'Done',
  under_way: 'Under way',
  blocked: 'Blocked',
  not_started: 'Not started',
};

/**
 * What a row is marked for, the worst first: something is in its way,
 * its day has passed, or a risk of some weight is open against it.
 */
export type BarFlag = 'blocked' | 'late' | 'at_risk';

export const BAR_FLAG_LABEL: Record<BarFlag, string> = {
  blocked: 'Blocked',
  late: 'Late',
  at_risk: 'At risk',
};

/** A risk open against a row, as the row's card names it. */
export interface RowRisk {
  id: string;
  title: string | null;
  level: RiskLevel;
}

export interface TimelineRow {
  id: string;
  name: string;
  kind: 'milestone' | 'deliverable';
  start: string;
  end: string;
  /** The colour of its milestone: the one picked for it, else its turn by its place in the plan. */
  series: number;
  /** The colour someone picked for a milestone; null for its turn, and for a deliverable. */
  picked: number | null;
  status: BarStatus;
  flag: BarFlag | null;
  /** How much of the bar is filled, 0 to 1: the deliverables done, or the done-when lines ticked. */
  filled: number;
  /** "2 of 5 deliverables done"; null where there is nothing to count. */
  progress: string | null;
  /** How many days past its day it is; 0 when it is not late. */
  daysLate: number;
  /** Who has a deliverable; null for a milestone, or while nobody has it. */
  owner: string | null;
  /** What is in the way: a deliverable's own reason, or each blocked deliverable of a milestone with its. */
  blockers: string[];
  /** The risks open against it, the highest first. */
  risks: RowRisk[];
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
  /** How many milestones with a day are left out, for not being under way today. */
  hidden: number;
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

type Span = Omit<TimelineRow, 'left' | 'width'>;

const LEVEL_ORDER: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };

/** A row is at risk for a risk of some weight: a low one is on its card, and marks nothing. */
const marks = (risk: RowRisk): boolean => risk.level !== 'low';

function flagOf(span: Pick<Span, 'status' | 'daysLate' | 'risks'>): BarFlag | null {
  if (span.status === 'blocked') return 'blocked';
  if (span.daysLate > 0) return 'late';
  return span.risks.some(marks) ? 'at_risk' : null;
}

const blockerOf = (deliverable: DeliverableView): string =>
  deliverable.blockedReason
    ? `${deliverable.name}: ${deliverable.blockedReason}`
    : deliverable.name;

/** "The risks tied to a row", for a milestone those of its deliverables too. */
function risksOn(
  risks: readonly RiskView[],
  milestoneId: string | null,
  deliverableIds: readonly string[]
): RowRisk[] {
  return risks
    .filter(
      (risk) =>
        risk.status === 'open' &&
        ((milestoneId !== null && risk.milestoneIds.includes(milestoneId)) ||
          risk.deliverableIds.some((id) => deliverableIds.includes(id)))
    )
    .map((risk) => ({
      id: risk.id,
      title: risk.title,
      level: riskLevel(risk.severity, risk.likelihood),
    }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

/** "High risk: The vendor slips", as a row's card lists it. */
export const riskLine = (risk: RowRisk): string =>
  `${RISK_LEVEL_LABEL[risk.level]} risk: ${risk.title ?? 'cannot be read right now'}`;

/**
 * The plan as a timeline, or null when nothing on it has a day. The
 * chart starts on a Monday and runs a few days past its last bar.
 */
export function timeline(
  project: {
    startedOn: string;
    milestones: readonly MilestoneView[];
    risks?: readonly RiskView[];
    members?: readonly { subject: string; name: string }[];
  },
  today: string,
  show: { deliverables: boolean; all?: boolean }
): Timeline | null {
  const spans: (Span & { current: boolean })[] = [];
  let dated = 0;
  let current = 0;
  const undated: string[] = [];
  const risks = project.risks ?? [];
  const nameOf = (subject: string | null): string | null =>
    project.members?.find((member) => member.subject === subject)?.name ?? null;
  const lateBy = (end: string, done: boolean): number =>
    done || end >= today ? 0 : daysBetween(end, today);
  let cursor = project.startedOn;
  for (const [place, milestone] of project.milestones.entries()) {
    const series = milestoneColour(milestone, place);
    const end = milestone.dueDate;
    const start = end ? earliest(cursor, end) : cursor;
    const stage = milestoneProgress(milestone);
    // Under way today: begun, and either not yet due or past its day with work left.
    const underWay = end !== null && start <= today && (end >= today || stage !== 'done');
    let shows = underWay;
    if (end) {
      const count = doneCount(milestone.deliverables);
      const span = {
        id: milestone.id,
        name: milestone.name,
        kind: 'milestone' as const,
        start,
        end,
        series,
        picked: milestone.color,
        status:
          stage === 'done'
            ? ('done' as const)
            : stage === 'blocked'
              ? ('blocked' as const)
              : stage === 'in_progress'
                ? ('under_way' as const)
                : ('not_started' as const),
        filled: stage === 'done' ? 1 : count.total === 0 ? 0 : count.done / count.total,
        progress:
          count.total === 0
            ? null
            : `${count.done} of ${count.total} ${count.total === 1 ? 'deliverable' : 'deliverables'} done`,
        daysLate: lateBy(end, stage === 'done'),
        owner: null,
        blockers: milestone.deliverables
          .filter((deliverable) => deliverable.status === 'blocked')
          .map(blockerOf),
        risks: risksOn(
          risks,
          milestone.id,
          milestone.deliverables.map((deliverable) => deliverable.id)
        ),
      };
      // What is marked is shown whenever it falls: a milestone blocked before it has begun.
      const flag = flagOf(span);
      shows = underWay || flag !== null;
      spans.push({ ...span, flag, current: shows });
      dated += 1;
      if (shows) current += 1;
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
      const lines = deliverable.doneWhen;
      const ticked = lines.filter((line) => line.met).length;
      const span = {
        id: deliverable.id,
        name: deliverable.name,
        kind: 'deliverable' as const,
        start: earliest(deliverable.startDate ?? start, due),
        end: due,
        series,
        picked: null,
        status: done
          ? ('done' as const)
          : deliverable.status === 'blocked'
            ? ('blocked' as const)
            : deliverable.status === 'not_started'
              ? ('not_started' as const)
              : ('under_way' as const),
        filled: done ? 1 : lines.length === 0 ? 0 : ticked / lines.length,
        progress: lines.length === 0 ? null : `${ticked} of ${lines.length} done`,
        daysLate: lateBy(due, done),
        owner: nameOf(deliverable.ownerSubject),
        blockers:
          deliverable.status === 'blocked' && deliverable.blockedReason
            ? [deliverable.blockedReason]
            : [],
        risks: risksOn(risks, null, [deliverable.id]),
      };
      spans.push({ ...span, flag: flagOf(span), current: shows });
    }
  }
  if (spans.length === 0) return null;
  // Only what is under way today, unless all of it is asked for or nothing is under way.
  const narrowed = !show.all && current > 0;
  const shown = narrowed ? spans.filter((span) => span.current) : spans;
  // The days drawn are those of the rows shown, so with the rest left out the chart closes
  // in on them; today stays on it, for a row that is late or has not begun.
  const edge = narrowed ? today : shown[0].start;
  const first = shown.reduce((day, span) => earliest(day, span.start), edge);
  const last = shown.reduce((day, span) => latest(day, span.end), edge);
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
    rows: shown.map(({ current: _current, ...span }) => ({
      ...span,
      left: at(span.start),
      // A bar covers its last day too; one that starts and ends the same day is a day wide.
      width: (daysBetween(span.start, span.end) + 1) / days,
    })),
    ticks: ticksOf(from, to).map((day) => ({ day, left: at(day) })),
    today: today >= from && today <= to ? at(today) + 0.5 / days : null,
    undated,
    hidden: narrowed ? dated - current : 0,
  };
}
