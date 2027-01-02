/**
 * A project as a screen shows it, and what is read off its plan: how it
 * is going, which milestone is next, how far along it is, and a line or
 * two on where things stand. Nothing here is stored — it is worked out
 * from the milestones and deliverables each time, against a `today` the
 * caller passes, so it is never out of step with the plan.
 *
 * Days are `YYYY-MM-DD` and are calendar days: no zone is applied to
 * them, and they are written out the same way on the server and in the
 * browser.
 */

import { PHASE_COLOURS } from '@renkei/ui/pure';
import type { FaqView, ProjectFileView, RequestView } from './asking';
import type { DecisionRule, DecisionView } from './decisions';
import type { FolderView } from './sharepoint';
import type { ProjectBotView } from './bots';
import type { ApprovalRule, CharterView } from './charter';
import { CLOSED_LABEL, type ClosedAs, type ClosedView } from './closing';
import type { RiskView } from './risks';
import type { DeliverableStatus, ProjectRole } from './roles';
import type { DoneWhenItem } from './sign-off';
import type { UpdateView } from './updates';

export interface MemberView {
  subject: string;
  /** Their name, else their email, else the subject. */
  name: string;
  role: ProjectRole;
  note: string | null;
  /** One of the people who say yes to the charter. */
  sponsor: boolean;
  /** Their rule here: work given to them goes straight to one of their bots. */
  botsLead: boolean;
  /**
   * An administrator deactivated them. They stay listed, so the work
   * they own can be seen and handed on, and are given nothing new.
   */
  inactive?: boolean;
  /**
   * The roles their permissions in the organization allow them here
   * (ceiling.ts); absent where nobody is choosing a role.
   */
  allows?: ProjectRole[];
}

export interface DeliverableView {
  id: string;
  name: string;
  ownerSubject: string | null;
  status: DeliverableStatus;
  dueDate: string | null;
  /** When work on it starts; null while nobody has said. Null in a list of projects' older rows. */
  startDate: string | null;
  /** What done looks like, line by line. */
  doneWhen: DoneWhenItem[];
  /** ISO instants: when it was last handed in, and last signed off or sent back (and by whom). */
  handedInAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** The note it was sent back with; null once it is signed off. */
  reviewNote: string | null;
  /** The bot helping with it, one its owner brought in; null for none. */
  helperAgentId: string | null;
  /** What is in the way while it is blocked; null otherwise, or while the project's key does not open. */
  blockedReason: string | null;
  /** The keys of the Jira and Service Management tickets it is tied to, oldest first. Empty in a list of projects. */
  tickets: string[];
}

/** The sign-off fields of a deliverable nobody has handed in or written a list for. */
export const NOT_HANDED_IN = {
  startDate: null,
  doneWhen: [],
  handedInAt: null,
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  helperAgentId: null,
  blockedReason: null,
  tickets: [],
} satisfies Partial<DeliverableView>;

export interface MilestoneView {
  id: string;
  name: string;
  dueDate: string | null;
  /** The day it was marked done, or null while it is open. */
  doneOn: string | null;
  /** The colour someone picked for it, as a place in MILESTONE_COLOURS; null while it has the one its place in the plan gives. */
  color: number | null;
  deliverables: DeliverableView[];
}

/**
 * The colours a milestone is drawn in on the timeline, by name: the
 * phase colours, in their order. One nobody picked a colour for takes
 * the next in turn, by where it comes in the plan.
 */
export const MILESTONE_COLOURS: readonly string[] = PHASE_COLOURS.map((colour) => colour.name);

export const isMilestoneColour = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value < MILESTONE_COLOURS.length;

/** The colour a milestone is drawn in: the one picked, else its turn by `place` in the plan. */
export const milestoneColour = (milestone: Pick<MilestoneView, 'color'>, place: number): number =>
  milestone.color ?? place % MILESTONE_COLOURS.length;

export interface ProjectView {
  id: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** The role of the person looking. */
  myRole: ProjectRole;
  members: MemberView[];
  /** The bots people brought in to help them, in the order they came. */
  bots: ProjectBotView[];
  milestones: MilestoneView[];
  /** The subjects of who says yes to the charter; empty until someone is named. */
  sponsors: string[];
  /** How many of them a charter needs. */
  charterApproval: ApprovalRule;
  /** The charter's versions, oldest first. Empty in a list of projects. */
  charters: CharterView[];
  /** What was asked for on it that the person looking may see, newest first. Empty in a list of projects. */
  requests: RequestView[];
  /** Its updates, newest first: the posted ones, and the draft for whoever may post it. Empty in a list of projects. */
  updates: UpdateView[];
  /** The files it holds, oldest first. Empty in a list of projects. */
  files: ProjectFileView[];
  /** The SharePoint folder its documents are kept in; null while they are kept in Renkei. */
  folder: FolderView | null;
  /** What could go wrong on it, as raised. Empty in a list of projects, and for a follower. */
  risks: RiskView[];
  /** Answers worth keeping, oldest first. Empty in a list of projects. */
  faqs: FaqView[];
  /** The decision log, newest first. Empty in a list of projects. */
  decisions: DecisionView[];
  /** How a decision is accepted here, and whether stakeholders vote. */
  decisionRule: DecisionRule;
  stakeholdersVote: boolean;
  /** Anyone in the organization can find and follow it. */
  isPublic: boolean;
  /** The day it was started. */
  startedOn: string;
  /** How it ended; null while it is running. */
  closed: ClosedView | null;
  /** Why the charter and notes cannot be read or written right now; null when they can. */
  locked: string | null;
}

export type Health = 'planning' | 'on_track' | 'needs_attention' | 'done' | ClosedAs;

export const HEALTH_LABEL: Record<Health, string> = {
  planning: 'Planning',
  on_track: 'On track',
  needs_attention: 'Needs attention',
  done: 'Done',
  ...CLOSED_LABEL,
};

export type MilestoneProgress = 'not_started' | 'in_progress' | 'blocked' | 'done';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

/** A day as typed or sent, when it is a real calendar day. */
export function parseDay(value: unknown): string | null {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().slice(0, 10) === value ? value : null;
}

/** The calendar day of an instant, in UTC. */
export const dayOf = (instant: Date): string => instant.toISOString().slice(0, 10);

const timeOf = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((timeOf(to) - timeOf(from)) / MS_PER_DAY);

/** "Fri, Dec 18", with the year when it is not `today`'s. */
export function dayLabel(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(timeOf(day));
}

/** "Dec 18": a day in a tight column. */
export function shortDay(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(timeOf(day));
}

/** How far off a day is, from today: "today", "tomorrow", "in 6 days", "3 days late". */
export function dayDistance(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return '1 day late';
  return days > 0 ? `in ${days} days` : `${-days} days late`;
}

export const allDeliverables = (project: Pick<ProjectView, 'milestones'>): DeliverableView[] =>
  project.milestones.flatMap((milestone) => milestone.deliverables);

/**
 * A milestone is done when it is marked done; blocked while any of its
 * work is; under way once any of its work has started.
 */
export function milestoneProgress(milestone: MilestoneView): MilestoneProgress {
  if (milestone.doneOn) return 'done';
  if (milestone.deliverables.some((deliverable) => deliverable.status === 'blocked'))
    return 'blocked';
  return milestone.deliverables.some((deliverable) => deliverable.status !== 'not_started')
    ? 'in_progress'
    : 'not_started';
}

/** The first milestone, in plan order, that is not done. */
export const nextMilestone = (project: Pick<ProjectView, 'milestones'>): MilestoneView | null =>
  project.milestones.find((milestone) => !milestone.doneOn) ?? null;

export interface DoneCount {
  done: number;
  total: number;
}

export function doneCount(deliverables: readonly DeliverableView[]): DoneCount {
  return {
    done: deliverables.filter((deliverable) => deliverable.status === 'done').length,
    total: deliverables.length,
  };
}

/**
 * How far along the whole plan is, 0 to 1: its deliverables done, or its
 * milestones done when it has no deliverables yet.
 */
export function progress(project: Pick<ProjectView, 'milestones'>): number {
  const work = doneCount(allDeliverables(project));
  if (work.total > 0) return work.done / work.total;
  if (project.milestones.length === 0) return 0;
  return (
    project.milestones.filter((milestone) => milestone.doneOn).length / project.milestones.length
  );
}

/** The day a deliverable is due: its own, else its milestone's. */
const dueOf = (deliverable: DeliverableView, milestone: MilestoneView): string | null =>
  deliverable.dueDate ?? milestone.dueDate;

export interface Attention {
  kind: 'late_milestone' | 'late_deliverable' | 'blocked' | 'no_owner';
  milestoneId: string;
  deliverableId: string | null;
  name: string;
  /** The day it was or is due; null only for blocked work with no day. */
  dueDate: string | null;
}

/**
 * The open milestones whose day comes before that of a milestone placed
 * earlier in the plan, each with the name of that earlier one (the
 * latest-dated, when several are). The order is the plan's to keep, so
 * this is a remark, never a refusal. Done milestones and ones with no
 * day are left out of it.
 */
export function outOfOrder(milestones: readonly MilestoneView[]): Map<string, string> {
  const found = new Map<string, string>();
  let latest: MilestoneView | null = null;
  for (const milestone of milestones) {
    if (milestone.doneOn || !milestone.dueDate) continue;
    if (latest?.dueDate && milestone.dueDate < latest.dueDate) found.set(milestone.id, latest.name);
    else latest = milestone;
  }
  return found;
}

/** Within this many days, a deliverable nobody has is worth saying so. */
export const NO_OWNER_HORIZON_DAYS = 14;

/**
 * What in the plan wants someone's eye today, in plan order: an open
 * milestone past its day, work that is blocked, work past its day, and
 * work due soon that nobody has. A deliverable is listed once: as
 * blocked before late, and late before nobody's.
 */
export function attention(project: Pick<ProjectView, 'milestones'>, today: string): Attention[] {
  const found: Attention[] = [];
  for (const milestone of project.milestones) {
    if (milestone.doneOn) continue;
    if (milestone.dueDate && milestone.dueDate < today) {
      found.push({
        kind: 'late_milestone',
        milestoneId: milestone.id,
        deliverableId: null,
        name: milestone.name,
        dueDate: milestone.dueDate,
      });
    }
    for (const deliverable of milestone.deliverables) {
      const due = dueOf(deliverable, milestone);
      if (deliverable.status === 'blocked') {
        found.push({
          kind: 'blocked',
          milestoneId: milestone.id,
          deliverableId: deliverable.id,
          name: deliverable.name,
          dueDate: due,
        });
        continue;
      }
      if (deliverable.status === 'done' || !due) continue;
      const late = due < today;
      const unowned =
        deliverable.ownerSubject === null && daysBetween(today, due) <= NO_OWNER_HORIZON_DAYS;
      if (!late && !unowned) continue;
      found.push({
        kind: late ? 'late_deliverable' : 'no_owner',
        milestoneId: milestone.id,
        deliverableId: deliverable.id,
        name: deliverable.name,
        dueDate: due,
      });
    }
  }
  return found;
}

/**
 * How a project is going. One that ended says how. Otherwise done when
 * every milestone is; needing attention when something is past its day
 * or blocked; still planning until anything has started; on track
 * otherwise.
 */
export function health(
  project: Pick<ProjectView, 'milestones'> & { closed?: Pick<ClosedView, 'as'> | null },
  today: string
): Health {
  const { milestones } = project;
  if (project.closed) return project.closed.as;
  if (milestones.length > 0 && milestones.every((milestone) => milestone.doneOn)) return 'done';
  if (attention(project, today).some((item) => item.kind !== 'no_owner')) return 'needs_attention';
  const started =
    milestones.some((milestone) => milestone.doneOn) ||
    allDeliverables(project).some((deliverable) => deliverable.status !== 'not_started');
  return started ? 'on_track' : 'planning';
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "5 people", or "5 people, 2 bots": who is on a project, counted. */
export const peopleCount = (members: readonly unknown[], bots: readonly unknown[] = []): string =>
  [
    count(members.length, 'person', 'people'),
    ...(bots.length > 0 ? [count(bots.length, 'bot', 'bots')] : []),
  ].join(', ');

/**
 * Where things stand, in a sentence or two written from the plan: how it
 * is going against its date, what is next and when, how much of that is
 * done, and what is blocked, late or nobody's.
 */
export function standing(
  project: Pick<ProjectView, 'milestones' | 'targetDate'> & {
    closed?: Pick<ClosedView, 'as' | 'at'> | null;
  },
  today: string
): string {
  if (project.closed)
    return `${CLOSED_LABEL[project.closed.as]} ${shortDay(project.closed.at.slice(0, 10), today)}.`;
  const state = health(project, today);
  const next = nextMilestone(project);
  if (project.milestones.length === 0)
    return 'There is no plan yet. Add the first milestone to say what done looks like.';
  if (state === 'done' || !next) return 'Every milestone is done.';
  const target = project.targetDate ? ` for ${dayLabel(project.targetDate, today)}` : '';
  const opening =
    state === 'planning'
      ? `Still planning${target ? `, aiming${target}` : ''}.`
      : state === 'needs_attention'
        ? `Needs attention${target ? ` to stay on course${target}` : ''}.`
        : `On track${target}.`;
  const when = next.dueDate
    ? `, due ${dayLabel(next.dueDate, today)} (${dayDistance(next.dueDate, today)})`
    : '';
  const work = doneCount(next.deliverables);
  const sentences = [opening, `${next.name} is next${when}.`];
  if (work.total > 0)
    sentences.push(
      `${work.done} of its ${count(work.total, 'deliverable', 'deliverables')} ${work.done === 1 ? 'is' : 'are'} done.`
    );
  const items = attention(project, today);
  const blocked = items.filter((item) => item.kind === 'blocked');
  if (blocked.length === 1) sentences.push(`${blocked[0].name} is blocked.`);
  else if (blocked.length > 1) sentences.push(`${blocked.length} deliverables are blocked.`);
  const late = items.filter((item) => item.kind === 'late_deliverable');
  const unowned = items.filter((item) => item.kind === 'no_owner');
  if (late.length === 1) sentences.push(`${late[0].name} is late.`);
  else if (late.length > 1) sentences.push(`${late.length} deliverables are late.`);
  if (unowned.length === 1) sentences.push(`${unowned[0].name} still needs an owner.`);
  else if (unowned.length > 1)
    sentences.push(`${unowned.length} deliverables still need an owner.`);
  return sentences.join(' ');
}

/**
 * What a project anyone here may find is called. Open to the people signed
 * in to this Renkei, never to the web: the name says whose it is, and the
 * hint says the rest.
 */
export const ORG_WIDE = 'Organization-wide';
export const ORG_WIDE_HINT =
  'Anyone signed in to Renkei here can find, read and follow this project. It is never open to the web.';
