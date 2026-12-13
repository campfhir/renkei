/**
 * Handing work in and signing it off. Whoever owns a deliverable hands
 * it in for a look; the product owner signs it off, which is what makes
 * it done, or sends it back with a note. A project with no product owner
 * is signed off by its project manager. And, read off the same facts,
 * what on a project is waiting on the person looking.
 */

import { isRecord, isString } from '@renkei/guards';
import { openCharter, type CharterView } from './charter';
import type { MemberView, ProjectView } from './plan';
import type { ProjectRole } from './roles';

/** One line of what done looks like for a deliverable, and whether it is met yet. */
export interface DoneWhenItem {
  text: string;
  met: boolean;
}

export const DONE_WHEN_MAX_ITEMS = 20;
export const DONE_WHEN_MAX_CHARS = 300;
export const REVIEW_NOTE_MAX_CHARS = 500;

/** The list out of anything shaped like one, trimmed to its limits; null for anything else. */
export function readDoneWhen(value: unknown): DoneWhenItem[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((item): DoneWhenItem[] => {
      if (!isRecord(item) || !isString(item.text)) return [];
      const text = item.text.trim().slice(0, DONE_WHEN_MAX_CHARS);
      return text ? [{ text, met: item.met === true }] : [];
    })
    .slice(0, DONE_WHEN_MAX_ITEMS);
}

/** The list as it was stored; empty when there is none or it could not be opened. */
export function parseDoneWhen(stored: string | null): DoneWhenItem[] {
  if (!stored) return [];
  try {
    return readDoneWhen(JSON.parse(stored)) ?? [];
  } catch {
    return [];
  }
}

interface Member {
  subject: string;
  role: ProjectRole;
}

/** Who signs work off: the product owners, or the project managers of a project with none. */
export function signersOf<T extends Member>(members: readonly T[]): T[] {
  const owners = members.filter((member) => member.role === 'product_owner');
  return owners.length > 0 ? owners : members.filter((member) => member.role === 'manager');
}

export const signsOff = (members: readonly Member[], subject: string): boolean =>
  signersOf(members).some((member) => member.subject === subject);

/** "Grace Hopper", "Grace Hopper or Ada Lovelace", or "the product owner" when nobody is named. */
export function signerNames(members: readonly MemberView[]): string {
  const names = signersOf(members).map((member) => member.name);
  if (names.length === 0) return 'the product owner';
  return names.length === 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}

/** Why this person may not send this deliverable back, or null when they may. */
export function sendBackRefusal(
  members: readonly Member[],
  subject: string,
  deliverable: { status: string }
): string | null {
  if (!signsOff(members, subject)) return 'Only whoever signs work off sends it back.';
  return deliverable.status === 'in_review' ? null : 'It has not been handed in for a look.';
}

export type WaitingKind =
  | 'charter_to_approve'
  | 'charter_sent_back'
  | 'to_sign_off'
  | 'sent_back'
  | 'no_charter'
  | 'requests_to_answer';

/** One thing on a project that is waiting on the person looking. */
export interface Waiting {
  kind: WaitingKind;
  text: string;
  /** The deliverable it is about, when it is about one. */
  deliverableId: string | null;
}

type Looked = Pick<ProjectView, 'members' | 'milestones' | 'sponsors' | 'myRole'> & {
  charters: readonly CharterView[];
  requests?: readonly { status: string }[];
};

/** What on this project is waiting on `subject`: theirs to approve, sign off or pick up again. */
export function waitingOn(project: Looked, subject: string): Waiting[] {
  const waiting: Waiting[] = [];
  const open = openCharter(project.charters);
  if (
    open?.status === 'waiting' &&
    project.sponsors.includes(subject) &&
    !open.approvedBy.includes(subject)
  )
    waiting.push({
      kind: 'charter_to_approve',
      text: 'The charter is waiting for your yes.',
      deliverableId: null,
    });
  if (open?.status === 'draft' && open.note && open.authorSubject === subject)
    waiting.push({
      kind: 'charter_sent_back',
      text: 'The charter came back from the sponsor with a note.',
      deliverableId: null,
    });
  if (
    project.charters.length === 0 &&
    (project.myRole === 'manager' || project.myRole === 'product_owner')
  )
    waiting.push({
      kind: 'no_charter',
      text: 'This project has no charter yet.',
      deliverableId: null,
    });
  const asked = (project.requests ?? []).filter((request) => request.status === 'open').length;
  if (asked > 0 && (project.myRole === 'manager' || project.myRole === 'product_owner'))
    waiting.push({
      kind: 'requests_to_answer',
      text:
        asked === 1
          ? 'A request is waiting for an answer.'
          : `${asked} requests are waiting for an answer.`,
      deliverableId: null,
    });
  const signs = signsOff(project.members, subject);
  for (const milestone of project.milestones) {
    for (const deliverable of milestone.deliverables) {
      if (signs && deliverable.status === 'in_review')
        waiting.push({
          kind: 'to_sign_off',
          text: `“${deliverable.name}” is ready for you to sign off.`,
          deliverableId: deliverable.id,
        });
      else if (
        deliverable.ownerSubject === subject &&
        deliverable.reviewNote !== null &&
        deliverable.status !== 'done' &&
        deliverable.status !== 'in_review'
      )
        waiting.push({
          kind: 'sent_back',
          text: `“${deliverable.name}” came back with a note.`,
          deliverableId: deliverable.id,
        });
    }
  }
  return waiting;
}
