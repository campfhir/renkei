/**
 * A project's updates: a short note on how the project stands, for
 * everyone on it. A draft is written from the plan and what happened in
 * the days it covers (`updateFacts`), by whoever runs the plan or their
 * bot; it is edited freely and reaches nobody until a person posts it.
 * A posted update that turns out wrong is corrected or deleted by the
 * project manager: one left standing with bad information is worse than
 * one that says it was edited.
 *
 * Pure: the project and the day are passed in.
 */

import { isRecord } from '@renkei/guards';
import { charterInForce } from './charter';
import { attention, nextMilestone, shortDay, type ProjectView } from './plan';
import { canChangePlan, type ProjectRole } from './roles';

export const UPDATE_MAX_CHARS = 6_000;
/** A draft covers this many days, ending the day it is written. */
export const UPDATE_DAYS = 7;

export type UpdateStatus = 'draft' | 'posted';

export const isUpdateStatus = (value: unknown): value is UpdateStatus =>
  value === 'draft' || value === 'posted';

/** An update as the screens show it. */
export interface UpdateView {
  id: string;
  status: UpdateStatus;
  /** The note; null while the project's key does not open. */
  text: string | null;
  periodStart: string;
  periodEnd: string;
  draftedBy: string;
  /** The bot that drafted it for that person, by name. */
  draftedByBot: string | null;
  postedBy: string | null;
  postedAt: string | null;
  /** When it was last corrected after it was posted; null when it never was. */
  editedAt: string | null;
  createdAt: string;
}

/** Whoever runs the plan drafts and posts its updates. */
export const canPostUpdates = (role: ProjectRole): boolean => canChangePlan(role);

/** The project manager corrects and deletes what was posted. */
export const canCorrectUpdates = (role: ProjectRole): boolean => role === 'manager';

/** What a person on the project sees: the posted updates, and the draft for whoever may post it. */
export const updatesFor = <T extends { status: string }>(
  updates: readonly T[],
  role: ProjectRole
): T[] => updates.filter((update) => update.status === 'posted' || canPostUpdates(role));

export const draftOf = (updates: readonly UpdateView[]): UpdateView | null =>
  updates.find((update) => update.status === 'draft') ?? null;

export const postedUpdates = (updates: readonly UpdateView[]): UpdateView[] =>
  updates.filter((update) => update.status === 'posted');

/** The days a draft written today covers. */
export function updatePeriod(today: string): { start: string; end: string } {
  const start = new Date(Date.parse(`${today}T00:00:00Z`) - (UPDATE_DAYS - 1) * 86_400_000);
  return { start: start.toISOString().slice(0, 10), end: today };
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** `{ text }`: the note as written. */
export function readUpdateText(body: unknown): Read<string> {
  const text =
    isRecord(body) && typeof body.text === 'string'
      ? body.text.trim().slice(0, UPDATE_MAX_CHARS)
      : '';
  return text
    ? { ok: true, value: text }
    : { ok: false, error: 'An update needs something in it.' };
}

/** What a draft is written from, each a line a person could say. */
export interface UpdateFacts {
  done: string[];
  waiting: string[];
  attention: string[];
  next: string[];
  other: string[];
}

type Looked = Pick<ProjectView, 'members' | 'milestones' | 'charters' | 'requests'>;

/** What happened on the project in the period, and how it stands at its end. */
export function updateFacts(project: Looked, period: { start: string; end: string }): UpdateFacts {
  const within = (instant: string | null): boolean => {
    const day = instant?.slice(0, 10);
    return day !== undefined && day >= period.start && day <= period.end;
  };
  const nameOf = (subject: string | null): string =>
    project.members.find((member) => member.subject === subject)?.name ?? 'nobody yet';
  // Days read as a person writes them: "Dec 18", with the year when it is another one.
  const on = (day: string): string => shortDay(day, period.end);
  const facts: UpdateFacts = { done: [], waiting: [], attention: [], next: [], other: [] };
  for (const milestone of project.milestones) {
    if (within(milestone.doneOn)) facts.done.push(`Milestone reached: ${milestone.name}.`);
    for (const deliverable of milestone.deliverables) {
      if (deliverable.status === 'done' && within(deliverable.reviewedAt))
        facts.done.push(
          `${deliverable.name} was signed off (${nameOf(deliverable.ownerSubject)}).`
        );
      else if (deliverable.status === 'in_review')
        facts.waiting.push(`${deliverable.name} is handed in and waiting to be signed off.`);
      else if (deliverable.reviewNote !== null && within(deliverable.reviewedAt))
        facts.waiting.push(`${deliverable.name} was sent back with a note.`);
    }
  }
  for (const item of attention(project, period.end))
    facts.attention.push(
      item.kind === 'blocked' || !item.dueDate
        ? `${item.name} is blocked.`
        : item.kind === 'no_owner'
          ? `${item.name} is due ${on(item.dueDate)} and nobody has it yet.`
          : `${item.name} was due ${on(item.dueDate)} and is not done.`
    );
  const coming = nextMilestone(project);
  if (coming) {
    facts.next.push(
      `Next milestone: ${coming.name}${coming.dueDate ? `, due ${on(coming.dueDate)}` : ''}.`
    );
    for (const deliverable of coming.deliverables)
      if (deliverable.status === 'in_progress' || deliverable.status === 'not_started')
        facts.next.push(
          `${deliverable.name}: ${deliverable.status === 'in_progress' ? 'in progress' : 'not started'}, ${nameOf(deliverable.ownerSubject)}.`
        );
  }
  const approved = charterInForce(project.charters);
  if (approved && within(approved.decidedAt))
    facts.other.push(`Version ${approved.version} of the charter was approved.`);
  const asked = project.requests.filter((request) => within(request.askedAt)).length;
  const open = project.requests.filter((request) => request.status === 'open').length;
  if (asked > 0 || open > 0)
    facts.other.push(
      `${asked} ${asked === 1 ? 'request' : 'requests'} came in; ${open} ${open === 1 ? 'is' : 'are'} waiting for an answer.`
    );
  return facts;
}

const SECTIONS: readonly { key: keyof UpdateFacts; title: string }[] = [
  { key: 'done', title: 'Done' },
  { key: 'waiting', title: 'Waiting on someone' },
  { key: 'attention', title: 'Needs attention' },
  { key: 'next', title: 'Coming up' },
  { key: 'other', title: 'Also' },
];

/** The facts as a plain note: what a draft says when no model writes it. */
export function plainUpdate(facts: UpdateFacts): string {
  const sections = SECTIONS.filter(({ key }) => facts[key].length > 0).map(
    ({ key, title }) => `${title}\n${facts[key].map((line) => `- ${line}`).join('\n')}`
  );
  return sections.length > 0
    ? sections.join('\n\n')
    : 'Nothing changed on the plan in these days, and nothing is late.';
}

export const UPDATE_SYSTEM =
  'You write a project’s status update for everyone on it, stakeholders included. Write a short note in plain words: one or two sentences on how the project stands, then what was done, what is waiting on someone, what needs attention and what comes next, each only if there is something to say. Use only the facts you are given; add nothing, promise nothing, and name no one who is not named in them. No greeting, no sign-off, no headings in capitals, no markdown beyond simple dashes for lists.';

/** What the model is shown to write a draft from. */
export function updatePrompt(
  project: Pick<ProjectView, 'name' | 'goal' | 'targetDate'>,
  period: { start: string; end: string },
  facts: UpdateFacts
): string {
  return [
    `Project: ${project.name}`,
    `Goal: ${project.goal ?? 'not written down'}`,
    `Needs to be done by: ${project.targetDate ?? 'no date set'}`,
    `This update covers ${period.start} to ${period.end}.`,
    '',
    'Facts:',
    plainUpdate(facts),
  ].join('\n');
}
