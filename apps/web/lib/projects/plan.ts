/**
 * why: nothing here is stored. It is worked out from the milestones and
 * deliverables each time, against a `today` the caller passes, so it is
 * never out of step with the plan.
 *
 * invariant: days are `YYYY-MM-DD` and are calendar days: no zone is
 * applied to them, and they are written out the same way on the server
 * and in the browser.
 */

import type { ProjectFileView, RequestView } from './asking';
import type { FolderView } from './sharepoint';
import type { ProjectBotView } from './bots';
import type { ApprovalRule, CharterView } from './charter';
import type { DeliverableStatus, ProjectRole } from './roles';
import type { DoneWhenItem } from './sign-off';
import type { UpdateView } from './updates';

export interface MemberView {
  subject: string;
  /** invariant: their name, else their email, else the subject. */
  name: string;
  role: ProjectRole;
  note: string | null;
  /** invariant: true for one of the people who say yes to the charter. */
  sponsor: boolean;
  /** invariant: their rule here: work given to them goes straight to one of their bots. */
  botsLead: boolean;
}

export interface DeliverableView {
  id: string;
  name: string;
  ownerSubject: string | null;
  status: DeliverableStatus;
  dueDate: string | null;
  doneWhen: DoneWhenItem[];
  /** invariant: ISO instants: when it was last handed in, and last signed off or sent back (and by whom). */
  handedInAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** invariant: the note it was sent back with; null once it is signed off. */
  reviewNote: string | null;
  /** invariant: the bot helping with it, one its owner brought in; null for none. */
  helperAgentId: string | null;
  /** invariant: the keys of the Jira and Service Management tickets it is tied to, oldest first. Empty in a list of projects. */
  tickets: string[];
}

export const NOT_HANDED_IN = {
  doneWhen: [],
  handedInAt: null,
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  helperAgentId: null,
  tickets: [],
} satisfies Partial<DeliverableView>;

export interface MilestoneView {
  id: string;
  name: string;
  dueDate: string | null;
  /** invariant: the day it was marked done, or null while it is open. */
  doneOn: string | null;
  deliverables: DeliverableView[];
}

export interface ProjectView {
  id: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** invariant: the role of the person looking. */
  myRole: ProjectRole;
  members: MemberView[];
  /** invariant: in the order they came. */
  bots: ProjectBotView[];
  milestones: MilestoneView[];
  /** invariant: subjects; empty until someone is named. */
  sponsors: string[];
  charterApproval: ApprovalRule;
  /** invariant: oldest first. Empty in a list of projects. */
  charters: CharterView[];
  /** invariant: only what the person looking may see, newest first. Empty in a list of projects. */
  requests: RequestView[];
  /** invariant: newest first: the posted ones, and the draft for whoever may post it. Empty in a list of projects. */
  updates: UpdateView[];
  /** invariant: oldest first. Empty in a list of projects. */
  files: ProjectFileView[];
  /** invariant: null while its documents are kept in Renkei. */
  folder: FolderView | null;
  /** invariant: why the charter and notes cannot be read or written right now; null when they can. */
  locked: string | null;
}

export type Health = 'planning' | 'on_track' | 'needs_attention' | 'done';

export const HEALTH_LABEL: Record<Health, string> = {
  planning: 'Planning',
  on_track: 'On track',
  needs_attention: 'Needs attention',
  done: 'Done',
};

export type MilestoneProgress = 'not_started' | 'in_progress' | 'done';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

/** invariant: null unless it is a real calendar day. */
export function parseDay(value: unknown): string | null {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().slice(0, 10) === value ? value : null;
}

/** invariant: in UTC. */
export const dayOf = (instant: Date): string => instant.toISOString().slice(0, 10);

const timeOf = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** invariant: whole days; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((timeOf(to) - timeOf(from)) / MS_PER_DAY);

/** example: "Fri, Dec 18", with the year when it is not `today`'s. */
export function dayLabel(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(timeOf(day));
}

/** example: "Dec 18", for a tight column. */
export function shortDay(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(timeOf(day));
}

/** example: "today", "tomorrow", "in 6 days", "3 days late". */
export function dayDistance(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return '1 day late';
  return days > 0 ? `in ${days} days` : `${-days} days late`;
}

export const allDeliverables = (project: Pick<ProjectView, 'milestones'>): DeliverableView[] =>
  project.milestones.flatMap((milestone) => milestone.deliverables);

/** invariant: a milestone is done when it is marked done; under way once any of its work has started. */
export function milestoneProgress(milestone: MilestoneView): MilestoneProgress {
  if (milestone.doneOn) return 'done';
  return milestone.deliverables.some((deliverable) => deliverable.status !== 'not_started')
    ? 'in_progress'
    : 'not_started';
}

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
 * invariant: 0 to 1: the plan's deliverables done, or its milestones done
 * when it has no deliverables yet.
 */
export function progress(project: Pick<ProjectView, 'milestones'>): number {
  const work = doneCount(allDeliverables(project));
  if (work.total > 0) return work.done / work.total;
  if (project.milestones.length === 0) return 0;
  return (
    project.milestones.filter((milestone) => milestone.doneOn).length / project.milestones.length
  );
}

const dueOf = (deliverable: DeliverableView, milestone: MilestoneView): string | null =>
  deliverable.dueDate ?? milestone.dueDate;

export interface Attention {
  kind: 'late_milestone' | 'late_deliverable' | 'no_owner';
  milestoneId: string;
  deliverableId: string | null;
  name: string;
  dueDate: string;
}

/** invariant: within this many days, a deliverable nobody has is worth saying so. */
export const NO_OWNER_HORIZON_DAYS = 14;

/**
 * invariant: in plan order. A deliverable that is both late and nobody's
 * is listed once, as late.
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
 * invariant: done when every milestone is; needing attention when
 * something is past its day; still planning until anything has started;
 * on track otherwise.
 */
export function health(project: Pick<ProjectView, 'milestones'>, today: string): Health {
  const { milestones } = project;
  if (milestones.length > 0 && milestones.every((milestone) => milestone.doneOn)) return 'done';
  if (attention(project, today).some((item) => item.kind !== 'no_owner')) return 'needs_attention';
  const started =
    milestones.some((milestone) => milestone.doneOn) ||
    allDeliverables(project).some((deliverable) => deliverable.status !== 'not_started');
  return started ? 'on_track' : 'planning';
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** example: "5 people", or "5 people, 2 bots". */
export const peopleCount = (members: readonly unknown[], bots: readonly unknown[] = []): string =>
  [
    count(members.length, 'person', 'people'),
    ...(bots.length > 0 ? [count(bots.length, 'bot', 'bots')] : []),
  ].join(', ');

export function standing(
  project: Pick<ProjectView, 'milestones' | 'targetDate'>,
  today: string
): string {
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
  const late = items.filter((item) => item.kind === 'late_deliverable');
  const unowned = items.filter((item) => item.kind === 'no_owner');
  if (late.length === 1) sentences.push(`${late[0].name} is late.`);
  else if (late.length > 1) sentences.push(`${late.length} deliverables are late.`);
  if (unowned.length === 1) sentences.push(`${unowned[0].name} still needs an owner.`);
  else if (unowned.length > 1)
    sentences.push(`${unowned.length} deliverables still need an owner.`);
  return sentences.join(' ');
}
